import {
    childNodes, getLink, isEditorOnly, isLegacyPrimitive, isMutedOrBypassed, isSubgraph, nodeById,
    subgraphInputTargets, widgetName,
} from "./compat.js";

const MAX_SUBFIELDS = 60;

// Node ids in the queued prompt are paths: a node inside a subgraph is "<subgraph node id>:<inner id>".
// Field ids are stored relative to the graph the Graph Grid sits in; the backend adds that graph's own path.

export function nodeByPath(root, path) {
    let graph = root;
    let node = null;
    for (const part of String(path).split(":")) {
        node = nodeById(graph, part);
        if (!node) return null;
        graph = node.subgraph;
    }
    return node;
}

export function pathTitle(root, path) {
    const titles = [];
    let graph = root;
    for (const part of String(path).split(":")) {
        const node = nodeById(graph, part);
        if (!node) break;
        titles.push(node.title || node.type);
        graph = node.subgraph;
    }
    return titles.join(" / ");
}

export const usable = (n) => !isEditorOnly(n) && !isMutedOrBypassed(n);

// A subgraph node's widget is not in the queued prompt; its value is written into every inner input
// wired to the matching subgraph input, through nested subgraphs too. Those inputs are what a cell overrides.
function subgraphTargets(n, slot, prefix) {
    const out = [];
    for (const { node, slot: innerSlot, input } of subgraphInputTargets(n, slot)) {
        if (!usable(node)) continue;
        const path = `${prefix}:${node.id}`;
        if (isSubgraph(node)) out.push(...subgraphTargets(node, innerSlot, path));
        else if (input.widget) out.push({ node: path, input: widgetName(input), class: node.comfyClass ?? node.type });
    }
    return out;
}

export function widgetTargets(n, name, path) {
    const slot = (n.inputs ?? []).findIndex((i) => widgetName(i) === name);
    return slot < 0 ? [] : subgraphTargets(n, slot, path);
}

function innerNodes(n, prefix, out) {
    for (const inner of childNodes(n)) {
        if (!usable(inner)) continue;
        const path = `${prefix}:${inner.id}`;
        out.set(path, { path, node: inner });
        if (isSubgraph(inner)) innerNodes(inner, path, out);
    }
}

export function upstreamNodes(plot, graph) {
    const out = new Map();
    const seen = new Set();
    const queue = [];
    const image = plot.inputs?.find((i) => i.name === "image");
    if (image?.link != null) queue.push(getLink(graph, image.link)?.origin_id);
    while (queue.length) {
        const id = queue.pop();
        if (id == null || seen.has(String(id))) continue;
        seen.add(String(id));
        const n = nodeById(graph, id);
        if (!n) continue;
        // Every node inside an upstream subgraph is listed, whether or not it feeds the image.
        if (usable(n)) {
            out.set(String(n.id), { path: String(n.id), node: n });
            if (isSubgraph(n)) innerNodes(n, String(n.id), out);
        }
        for (const i of n.inputs ?? []) if (i.link != null) queue.push(getLink(graph, i.link)?.origin_id);
    }
    return [...out.values()].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

let loraFiles = null;
export const getLoraFiles = () => loraFiles;
export const setLoraFiles = (files) => { loraFiles = files; };

// A widget whose value is an object or list is offered as one field per primitive inside it,
// named "<widget>.<key>[.<key>]"; the backend resolves the same path in the queued prompt.
function subFields(name, value, out, depth = 0) {
    if (out.length >= MAX_SUBFIELDS || depth > 3) return;
    if (value === null || typeof value !== "object") {
        const key = name.split(".").pop();
        const kind = typeof value === "boolean" ? "toggle" : typeof value === "number" ? "number" : "text";
        const isLora = key === "lora" && typeof value === "string";
        out.push({ name, type: isLora ? "combo" : kind, value,
            options: isLora ? { values: () => loraFiles ?? [] } : {} });
        return;
    }
    const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
    for (const [k, v] of entries) subFields(`${name}.${k}`, v, out, depth + 1);
}

export function fieldWidgets(n, path) {
    // A widget driven by a legacy Primitive node gets the Primitive's value inlined into the prompt,
    // so it can still be overridden; any other link means the value comes from a real node.
    const linked = new Set((n.inputs ?? []).filter((i) => {
        if (i.link == null || !i.widget) return false;
        const origin = nodeById(n.graph, getLink(n.graph, i.link)?.origin_id);
        return !isLegacyPrimitive(origin);
    }).map((i) => i.widget.name));
    const out = [];
    for (const w of n.widgets ?? []) {
        if (!w.name || w.value === undefined || linked.has(w.name) || w.type === "button"
            || w.name === "control_after_generate" || w.serialize === false) continue;
        if (isSubgraph(n)) {
            if (widgetTargets(n, w.name, path).length) out.push(w);
            continue;
        }
        if (w.value !== null && typeof w.value === "object") {
            const parts = [];
            subFields(w.name, w.value, parts);
            out.push(...parts);
        } else {
            out.push(w);
        }
    }
    return out;
}

export function widgetInfo(graph, field) {
    const n = nodeByPath(graph, field.node);
    const w = n && fieldWidgets(n, String(field.node)).find((x) => x.name === field.input);
    if (!w) return { kind: "text", missing: true, title: `#${field.node}`, options: [] };
    let options = w.options?.values;
    if (typeof options === "function") options = options();
    const kind = w.type === "combo" ? "combo" : w.type === "number" || w.type === "slider" ? "number"
        : w.type === "toggle" || typeof w.value === "boolean" ? "boolean" : "text";
    return { kind, options: Array.isArray(options) ? options : [], current: w.value, title: pathTitle(graph, field.node),
        integer: w.options?.precision === 0 || (w.options?.round === 1) };
}

// A subgraph node's widget is not in the queued prompt, so each field on one is given the inner
// inputs it feeds as "targets". Doing it at queue time, not when the grid is saved, keeps them
// current when a subgraph is rewired after the grid was made.
export function addSubgraphTargets(output, root) {
    for (const [id, pn] of Object.entries(output ?? {})) {
        if (pn?.class_type !== "GraphGrid" || typeof pn.inputs?.config !== "string") continue;
        const plot = nodeByPath(root, id);
        if (!plot) continue;
        const graph = plot.graph ?? root;
        let cfg;
        try { cfg = JSON.parse(pn.inputs.config); } catch { continue; }
        for (const sec of [cfg?.x, cfg?.y]) {
            for (const f of Array.isArray(sec?.fields) ? sec.fields : []) {
                const n = f && nodeByPath(graph, f.node);
                if (n && isSubgraph(n)) f.targets = widgetTargets(n, f.input, String(f.node));
                else if (f) delete f.targets;
            }
        }
        pn.inputs.config = JSON.stringify(cfg);
    }
}
