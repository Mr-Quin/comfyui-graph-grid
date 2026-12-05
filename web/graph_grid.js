import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { hideWidget, h, injectCss } from "./lib/dom.js";
import { parseConfig } from "./lib/config.js";
import { openEditor, renderSummary } from "./lib/editor.js";
import { addSubgraphTargets, nodeByPath } from "./lib/graph.js";

const SUMMARY_HEIGHT = 54;

// ---------- run progress ----------

const PROGRESS_DONE_MS = 2500;
const running = new Set();

function progressText({ done, total, stage, columns }) {
    if (stage === "drawing") return `Drawing the grid (${total} cells)…`;
    if (stage === "done") return `Done: ${total} cells`;
    if (!done || !columns) return `Rendering cell ${done} / ${total}`;
    const row = Math.floor((done - 1) / columns) + 1;
    const col = ((done - 1) % columns) + 1;
    return `Rendering cell ${done} / ${total} · row ${row}, column ${col}`;
}

function showProgress(el, detail) {
    const { done, total, stage } = detail;
    const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
    el.replaceChildren(h("div", { class: "gg-mini-line" }, progressText(detail)),
        h("div", { class: "gg-bar" }, h("div", { style: `width: ${stage === "cells" ? pct : 100}%` })));
}

// The summary is part of the node body, which zoomed-out views (and Nodes 2.0's simplified view) leave
// out, so the count also goes in the title. serialize() keeps the real title in saved workflows.
function setTitleProgress(node, detail) {
    if (node.ggTitle === undefined) node.ggTitle = node.title;
    const tag = detail.stage === "cells" ? `${detail.done}/${detail.total}` : "drawing…";
    node.title = `${node.ggTitle} · ${tag}`;
}

function restoreTitle(node) {
    if (node.ggTitle === undefined) return;
    node.title = node.ggTitle;
    node.ggTitle = undefined;
}

api.addEventListener("graphgrid.progress", ({ detail }) => {
    const node = nodeByPath(app.graph, detail?.node);
    if (!node?.ggProgress) return;
    running.add(node);
    node.ggProgress(detail);
    if (detail.stage === "done") {
        running.delete(node);
        setTimeout(() => node.ggRefresh?.(), PROGRESS_DONE_MS);
    }
});

for (const ev of ["execution_error", "execution_interrupted"]) {
    api.addEventListener(ev, () => {
        for (const node of running) node.ggRefresh?.();
        running.clear();
    });
}

app.registerExtension({
    name: "graphgrid.editor",
    setup() {
        const graphToPrompt = app.graphToPrompt;
        app.graphToPrompt = async function (...args) {
            const result = await graphToPrompt.apply(this, args);
            try {
                addSubgraphTargets(result?.output, app.graph);
            } catch (e) {
                console.warn("Graph Grid: could not resolve subgraph fields", e);
            }
            return result;
        };
    },
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "GraphGrid") return;
        const onNodeCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = onNodeCreated?.apply(this, arguments);
            const node = this;
            const configWidget = node.widgets.find((w) => w.name === "config");
            if (!configWidget) return r;
            injectCss();
            hideWidget(configWidget);

            const mini = h("div", { class: "gg-mini" });
            const refresh = () => {
                restoreTitle(node);
                renderSummary(mini, parseConfig(configWidget.value));
                node.setDirtyCanvas?.(true, true);
            };
            node.addWidget("button", "Edit grid…", null, () => openEditor(node, configWidget, refresh), { serialize: false });
            if (typeof node.addDOMWidget === "function") {
                node.addDOMWidget("gg_summary", "div", mini, {
                    serialize: false, getValue: () => "", setValue: () => {},
                    getMinHeight: () => SUMMARY_HEIGHT, getMaxHeight: () => SUMMARY_HEIGHT,
                });
            }
            node.ggRefresh = refresh;
            node.ggProgress = (detail) => {
                showProgress(mini, detail);
                if (detail.stage === "done") restoreTitle(node);
                else setTitleProgress(node, detail);
                node.setDirtyCanvas?.(true, true);
            };
            const serialize = node.serialize;
            node.serialize = function () {
                const data = serialize.apply(this, arguments);
                if (node.ggTitle !== undefined) data.title = node.ggTitle;
                return data;
            };
            const onConfigure = node.onConfigure;
            node.onConfigure = function () {
                const res = onConfigure?.apply(this, arguments);
                hideWidget(configWidget);
                refresh();
                return res;
            };
            refresh();
            if (node.size[0] < 320) node.setSize([320, node.size[1]]);
            return r;
        };
    },
});
