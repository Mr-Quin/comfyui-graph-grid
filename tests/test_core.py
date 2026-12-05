import json
import sys
import unittest
from pathlib import Path

# The repository root is the ComfyUI package, whose __init__ needs torch; import core.py on its own.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from core import plan, render_label  # noqa: E402

INPUT_TYPES = {
    "UNETLoader": {"required": {"unet_name": (["a.safetensors", "b.safetensors"],)}},
    "CLIPTextEncode": {"required": {"text": ("STRING", {"multiline": True}), "clip": ("CLIP",)}},
    "KSampler": {"required": {"model": ("MODEL",), "positive": ("CONDITIONING",),
                              "seed": ("INT", {"min": 0, "max": 100}), "cfg": ("FLOAT", {})}},
    "VAEDecode": {"required": {"samples": ("LATENT",)}},
    "GraphGrid": {"required": {"image": ("IMAGE",)}},
}
EMPTY = {"fields": [], "entries": []}


def prompt(scope=""):
    """UNETLoader -> KSampler <- CLIPTextEncode, KSampler -> VAEDecode -> GraphGrid, under an optional subgraph path."""
    p = lambda i: f"{scope}:{i}" if scope else str(i)  # noqa: E731
    return {
        p(1): {"class_type": "UNETLoader", "inputs": {"unet_name": "a.safetensors"}},
        p(2): {"class_type": "CLIPTextEncode", "inputs": {"text": "1girl", "clip": ["7", 0]}},
        p(3): {"class_type": "CLIPTextEncode", "inputs": {"text": "worst quality", "clip": ["7", 0]}},
        p(4): {"class_type": "KSampler", "inputs": {"model": [p(1), 0], "positive": [p(2), 0], "seed": 5, "cfg": 4.0}},
        p(5): {"class_type": "VAEDecode", "inputs": {"samples": [p(4), 0]}},
        p(9): {"class_type": "GraphGrid", "inputs": {"image": [p(5), 0]}},
        "7": {"class_type": "CLIPLoader", "inputs": {}},
    }


def run(config, scope="", nodes=None):
    nodes = nodes or prompt(scope)
    grid_id = f"{scope}:9" if scope else "9"
    return plan(json.dumps(config), nodes.__getitem__, grid_id, lambda c: INPUT_TYPES.get(c, {"required": {}}))


def axis(fields, *rows):
    return {"fields": fields, "entries": [{"values": r} for r in rows], "label": "{auto}"}


def cell_inputs(graph, r, c, nid):
    return graph[f"9.gg.{r}.{c}.{nid}"]["inputs"]


class PlanTest(unittest.TestCase):
    def test_only_nodes_downstream_of_an_override_are_copied(self):
        graph, prev, xs, _ = run({"x": axis([{"node": "4", "input": "seed", "alias": "seed"}],
                                            {"seed": "1"}, {"seed": "2"}), "y": EMPTY})
        self.assertEqual({k.split(".")[-1] for k in graph if ".gg.0.0." in k}, {"4", "5"})
        self.assertEqual(cell_inputs(graph, 0, 1, "4")["seed"], 2)
        self.assertEqual(cell_inputs(graph, 0, 0, "4")["model"], ["1", 0])
        self.assertEqual(cell_inputs(graph, 0, 1, "5")["samples"], ["9.gg.0.1.4", 0])
        self.assertEqual([label for label, _ in xs], ["1", "2"])
        self.assertEqual(prev, "9.gg.collect.0.1")

    def test_columns_apply_before_rows_and_v_is_the_previous_value(self):
        graph, *_ = run({"x": axis([{"node": "2", "input": "text", "alias": "p"}], {"p": "{v}, smile"}),
                         "y": axis([{"node": "2", "input": "text", "alias": "q"}], {"q": "masterpiece, {v}"})})
        self.assertEqual(cell_inputs(graph, 0, 0, "2")["text"], "masterpiece, 1girl, smile")

    def test_subgraph_targets_set_every_inner_input(self):
        field = {"node": "50", "input": "text", "alias": "neg",
                 "targets": [{"node": "2", "input": "text"}, {"node": "3", "input": "text"}]}
        nodes = prompt()
        nodes["4"]["inputs"]["negative"] = ["3", 0]
        graph, *_ = run({"x": axis([field], {"neg": "lowres"}), "y": EMPTY}, nodes=nodes)
        self.assertEqual(cell_inputs(graph, 0, 0, "2")["text"], "lowres")
        self.assertEqual(cell_inputs(graph, 0, 0, "3")["text"], "lowres")

    def test_field_ids_are_relative_to_the_grid_subgraph(self):
        graph, *_ = run({"x": axis([{"node": "1", "input": "unet_name", "alias": "m"}], {"m": "b.safetensors"}),
                         "y": EMPTY}, scope="40")
        self.assertEqual(graph["40:9.gg.0.0.40:1"]["inputs"]["unet_name"], "b.safetensors")

    def test_bad_fields_are_reported(self):
        cases = [
            ({"node": "4", "input": "model", "alias": "m"}, "x", "wired to another node"),
            ({"node": "4", "input": "nope", "alias": "m"}, "x", "has no input 'nope'"),
            ({"node": "77", "input": "seed", "alias": "m"}, "1", "not upstream"),
            ({"node": "4", "input": "seed", "alias": "m"}, "500", "above the maximum 100"),
            ({"node": "4", "input": "seed", "alias": "m"}, "1.5", "not a whole number"),
            ({"node": "1", "input": "unet_name", "alias": "m"}, "c.safetensors", "not one of the options"),
            ({"node": "50", "input": "text", "alias": "m", "targets": []}, "x", "no longer passes 'text'"),
            ({"node": "50", "input": "text", "alias": "m", "targets": [{"node": "2"}]}, "x", "malformed targets"),
            ({"node": "4", "input": "seed", "alias": "m"}, "", "no row or column sets a value"),
        ]
        for field, value, message in cases:
            with self.subTest(message), self.assertRaisesRegex(ValueError, message):
                run({"x": axis([field], {"m": value}), "y": EMPTY})


class LabelTest(unittest.TestCase):
    def test_cases_shared_with_the_editor(self):
        cases = json.loads((Path(__file__).parent / "label_cases.json").read_text(encoding="utf-8"))
        for c in cases:
            with self.subTest(template=c["template"], values=c["values"]):
                self.assertEqual(render_label(c["template"], c["values"], c["fields"], c["index"]), c["expect"])


if __name__ == "__main__":
    unittest.main()
