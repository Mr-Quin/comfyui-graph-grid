"""Graph Grid for ComfyUI. The grid format and the planning live in core.py."""
import json

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFont

import nodes as comfy_nodes

from .core import EMPTY_CONFIG, plan

try:
    from server import PromptServer
except ImportError:
    PromptServer = None

WEB_DIRECTORY = "./web"

BATCH_MODES = ["side by side", "first image", "animate"]
MAX_GRID_PIXELS = 100_000_000
MAX_OUTPUT_BYTES = 4 * 1024 ** 3


def _progress(owner, done, total, stage, columns=0):
    # Shown on the Graph Grid node by web/graph_grid.js; cached cells send nothing, so counts can jump.
    server = getattr(PromptServer, "instance", None) if PromptServer else None
    if server is not None and owner:
        server.send_sync("graphgrid.progress", {"node": owner, "done": done, "total": total, "stage": stage,
                                                "columns": columns}, server.client_id)


def _class_has_fingerprint(class_type):
    cls = comfy_nodes.NODE_CLASS_MAPPINGS.get(class_type)
    return cls is not None and (hasattr(cls, "IS_CHANGED") or hasattr(cls, "fingerprint_inputs"))


class GraphGrid:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "image": ("IMAGE", {"lazy": True, "tooltip": "The image each cell shows. Everything upstream can be varied."}),
                "config": ("STRING", {"multiline": True, "default": EMPTY_CONFIG}),
                "cell_scale": ("FLOAT", {"default": 0.5, "min": 0.1, "max": 1.0, "step": 0.05}),
                "font_size": ("INT", {"default": 28, "min": 8, "max": 96}),
                "save_cells": ("BOOLEAN", {"default": False, "tooltip": "Also save every cell at full size."}),
                "cells_prefix": ("STRING", {"default": "graph_grid/cells",
                                            "tooltip": "Folder/prefix for saved cells; files get row, column and labels."}),
                "batch": (BATCH_MODES, {"default": "side by side",
                                        "tooltip": "Cells with several images: lay them side by side, keep the first, "
                                                   "or animate (one grid per frame, for a video or animated save node)."}),
            },
            "hidden": {"dynprompt": "DYNPROMPT", "unique_id": "UNIQUE_ID"},
        }

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("grid",)
    FUNCTION = "plot"
    CATEGORY = "Graph Grid"

    @classmethod
    def IS_CHANGED(cls, config="", **kwargs):
        # A cached plot is reused before plot() runs, so if an override targets a node whose output
        # depends on outside state (a file it loads, say), only re-planning lets the clones notice.
        try:
            cfg = json.loads(config or EMPTY_CONFIG)
            fields = [f for key in ("x", "y") for f in (cfg.get(key) or {}).get("fields", [])]
            classes = {f.get("class") for f in fields} | {t.get("class") for f in fields for t in f.get("targets") or []}
        except (ValueError, AttributeError, TypeError):
            return config
        return float("nan") if any(c and _class_has_fingerprint(c) for c in classes) else config

    def check_lazy_status(self, **kwargs):
        # Never ask for the image: the original chain must not run, each cell runs its own copy of it.
        return []

    def plot(self, config, cell_scale, font_size, dynprompt, unique_id, image=None,
             save_cells=False, cells_prefix="graph_grid/cells", batch="side by side"):
        graph, prev, xs, ys = plan(config, dynprompt.get_node, unique_id,
                                   lambda c: comfy_nodes.NODE_CLASS_MAPPINGS[c].INPUT_TYPES(),
                                   save_cells, cells_prefix)
        _progress(unique_id, 0, len(xs) * len(ys), "cells")

        layout = json.dumps({"columns": [c[0] for c in xs], "rows": [r[0] for r in ys]})
        draw = f"{unique_id}.gg.draw"
        graph[draw] = {"class_type": "GraphGridDraw", "inputs": {
            "images": [prev, 0], "layout": layout, "cell_scale": cell_scale, "font_size": font_size,
            "batch": batch, "owner": unique_id}}
        return {"result": ([draw, 0],), "expand": graph}


class GraphGridCollect:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"image": ("IMAGE",)}, "optional": {
            "previous": ("GRAPH_GRID_IMAGES",),
            "owner": ("STRING", {"default": ""}),
            "index": ("INT", {"default": 0, "min": 0, "max": 1 << 30}),
            "total": ("INT", {"default": 0, "min": 0, "max": 1 << 30}),
            "columns": ("INT", {"default": 0, "min": 0, "max": 1 << 30}),
        }}

    DEV_ONLY = True
    RETURN_TYPES = ("GRAPH_GRID_IMAGES",)
    FUNCTION = "collect"
    CATEGORY = "Graph Grid/internal"

    def collect(self, image, previous=None, owner="", index=0, total=0, columns=0):
        _progress(owner, index, total, "cells", columns)
        return ((previous or []) + [image],)


class GraphGridDraw:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "images": ("GRAPH_GRID_IMAGES",),
            "layout": ("STRING", {"default": "{}"}),
            "cell_scale": ("FLOAT", {"default": 0.5}),
            "font_size": ("INT", {"default": 28}),
        }, "optional": {
            "batch": (BATCH_MODES, {"default": "side by side"}),
            "owner": ("STRING", {"default": ""}),
        }}

    DEV_ONLY = True
    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "draw"
    CATEGORY = "Graph Grid/internal"

    @staticmethod
    def _font(size):
        try:
            return ImageFont.load_default(size=size)
        except TypeError:
            return ImageFont.load_default()

    @staticmethod
    def _to_pil(frame):
        return Image.fromarray((frame.cpu().numpy() * 255).clip(0, 255).astype(np.uint8))

    @staticmethod
    def _fit_text(face, text, width):
        if face.getlength(text) <= width:
            return text
        while text and face.getlength(text + "…") > width:
            text = text[:-1]
        return text + "…"

    def _wrap(self, face, text, width, lines=4):
        out, line = [], ""
        for word in text.split(" "):
            candidate = f"{line} {word}".strip()
            if line and face.getlength(candidate) > width:
                out.append(line)
                line = word
            else:
                line = candidate
        out.append(line)
        if len(out) > lines:
            out = out[:lines]
            out[-1] = self._fit_text(face, out[-1] + " …", width)
        return "\n".join(self._fit_text(face, ln, width) for ln in out)

    def draw(self, images, layout, cell_scale, font_size, batch="side by side", owner=""):
        _progress(owner, len(images), len(images), "drawing")
        spec = json.loads(layout)
        cols, rows = spec["columns"], spec["rows"]
        if not images or any(img.shape[0] == 0 for img in images):
            raise ValueError("Graph Grid: a cell produced no image")
        if len(images) != len(cols) * len(rows):
            raise ValueError(f"Graph Grid: got {len(images)} cells for a {len(cols)}x{len(rows)} grid")

        if batch == "animate":
            sources = [list(img) for img in images]
        elif batch == "first image":
            sources = [[img[0]] for img in images]
        else:
            sources = [[torch.cat(list(img), dim=1)] for img in images]
        frames = max(len(s) for s in sources)

        # Cells can differ in size; each is scaled by cell_scale and centred in a box that fits the largest.
        cw = max(1, int(max(f.shape[1] for s in sources for f in s) * cell_scale))
        ch = max(1, int(max(f.shape[0] for s in sources for f in s) * cell_scale))
        face = self._font(font_size)
        line_h = int(font_size * 1.25)
        col_text = [self._wrap(face, c, cw - 20) for c in cols]
        top = (max(t.count("\n") for t in col_text) + 1) * line_h + 20 if any(cols) else 0
        row_text = [self._fit_text(face, r, max(cw, 400)) for r in rows]
        left = int(max(face.getlength(r) for r in row_text)) + 30 if any(rows) else 0
        width, height = left + cw * len(cols), top + ch * len(rows)
        if width * height > MAX_GRID_PIXELS or width * height * 3 * 4 * frames > MAX_OUTPUT_BYTES:
            raise ValueError(f"Graph Grid: the grid would be {width}x{height} px x {frames} frames, too large; "
                             "lower cell_scale, use fewer cells, or pick batch 'first image'")

        base = Image.new("RGB", (width, height), "white")
        d = ImageDraw.Draw(base)
        for c, text in enumerate(col_text):
            d.multiline_text((left + c * cw + 10, 10), text, fill="black", font=face)
        for r, label in enumerate(row_text):
            d.text((10, top + r * ch + ch // 2 - font_size // 2), label, fill="black", font=face)

        fitted = {}

        def tile(i, f):
            # Shorter cells hold their last frame.
            k = min(f, len(sources[i]) - 1)
            if (i, k) not in fitted:
                im = self._to_pil(sources[i][k])
                s = min(cw / im.width, ch / im.height, cell_scale)
                fitted[(i, k)] = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
            return fitted[(i, k)]

        out = np.empty((frames, height, width, 3), dtype=np.uint8)
        for f in range(frames):
            grid = base.copy()
            for r in range(len(rows)):
                for c in range(len(cols)):
                    t = tile(r * len(cols) + c, f)
                    grid.paste(t, (left + c * cw + (cw - t.width) // 2, top + r * ch + (ch - t.height) // 2))
            out[f] = np.asarray(grid)
        _progress(owner, len(images), len(images), "done")
        return (torch.from_numpy(out).float().div_(255.0),)


NODE_CLASS_MAPPINGS = {"GraphGrid": GraphGrid, "GraphGridCollect": GraphGridCollect, "GraphGridDraw": GraphGridDraw}
NODE_DISPLAY_NAME_MAPPINGS = {"GraphGrid": "Graph Grid", "GraphGridCollect": "Graph Grid Collect", "GraphGridDraw": "Graph Grid Draw"}
