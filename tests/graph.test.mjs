import { test } from "node:test";
import assert from "node:assert/strict";
import { addSubgraphTargets, fieldWidgets, upstreamNodes, widgetTargets } from "../web/lib/graph.js";

// Just enough of LiteGraph for the graph helpers: string ids, a Map of links, subgraph inputs with linkIds.
class Graph {
    constructor() { this.nodes = []; this.links = new Map(); this.inputs = []; this.nextLink = 1; }
    add(node) { node.graph = this; this.nodes.push(node); return node; }
    getNodeById(id) { return this.nodes.find((n) => String(n.id) === String(id)) ?? null; }
    link(from, fromSlot, to, toSlot) {
        const id = this.nextLink++;
        this.links.set(id, { id, origin_id: from.id, origin_slot: fromSlot, target_id: to.id, target_slot: toSlot });
        if (to.inputs?.[toSlot]) to.inputs[toSlot].link = id;
        return id;
    }
    feed(slot, to, toSlot) {
        const id = this.link({ id: "-10" }, slot, to, toSlot);
        this.inputs[slot].linkIds.push(id);
    }
}

const node = (id, type, widgets = {}, { inputs = [], ...extra } = {}) => ({
    id: String(id), type, comfyClass: type, mode: 0,
    widgets: Object.entries(widgets).map(([name, value]) => ({ name, value, type: typeof value === "number" ? "number" : "text" })),
    inputs: [
        ...inputs.map((name) => ({ name, link: null })),
        ...Object.keys(widgets).map((name) => ({ name, link: null, widget: { name } })),
    ],
    ...extra,
});

const subgraphNode = (id, title, inner, values) =>
    node(id, `uuid-${id}`, values, { title, isVirtualNode: true, subgraph: inner });

// Root: [Loader subgraph #10] -> Sampler #2 -> GraphGrid #9.
// Inside #10: a nested subgraph #20 whose UNETLoader #21 takes unet_name, and two text encoders
// #11 and #12 that both take the subgraph's "text" input.
function workflow() {
    const nested = new Graph();
    const unet = nested.add(node(21, "UNETLoader", { unet_name: "a.safetensors" }));
    nested.add(node(22, "Note", { text: "" }, { isVirtualNode: true }));
    nested.inputs = [{ name: "unet_name", linkIds: [] }];
    nested.feed(0, unet, 0);

    const inner = new Graph();
    const enc1 = inner.add(node(11, "CLIPTextEncode", { text: "" }));
    const enc2 = inner.add(node(12, "CLIPTextEncode", { text: "" }));
    const muted = inner.add(node(13, "CLIPTextEncode", { text: "" }, { mode: 2 }));
    const nestedNode = inner.add(subgraphNode(20, "Loader", nested, { unet_name: "a.safetensors" }));
    inner.inputs = [{ name: "text", linkIds: [] }, { name: "unet_name", linkIds: [] }];
    inner.feed(0, enc1, 0);
    inner.feed(0, enc2, 0);
    inner.feed(0, muted, 0);
    inner.feed(1, nestedNode, 0);

    const root = new Graph();
    const loader = root.add(subgraphNode(10, "Loader Clip", inner, { text: "1girl", unet_name: "a.safetensors" }));
    const sampler = root.add(node(2, "KSampler", { seed: 1 }, { inputs: ["model"] }));
    const unrelated = root.add(node(3, "KSampler", { seed: 1 }));
    const grid = root.add(node(9, "GraphGrid", {}, { inputs: ["image"] }));
    root.link(loader, 0, sampler, 0);
    root.link(sampler, 0, grid, 0);
    return { root, loader, grid, unrelated };
}

test("a subgraph widget resolves to every inner input it feeds, skipping muted ones", () => {
    const { loader } = workflow();
    assert.deepEqual(widgetTargets(loader, "text", "10"), [
        { node: "10:11", input: "text", class: "CLIPTextEncode" },
        { node: "10:12", input: "text", class: "CLIPTextEncode" },
    ]);
});

test("a subgraph widget resolves through a nested subgraph", () => {
    const { loader } = workflow();
    assert.deepEqual(widgetTargets(loader, "unet_name", "10"),
        [{ node: "10:20:21", input: "unet_name", class: "UNETLoader" }]);
});

test("the picker lists subgraph nodes and their contents, not editor-only or unrelated nodes", () => {
    const { root, grid } = workflow();
    assert.deepEqual(upstreamNodes(grid, root).map((c) => c.path), ["2", "10", "10:11", "10:12", "10:20", "10:20:21"]);
});

test("a subgraph node offers the widgets it passes on", () => {
    const { loader } = workflow();
    assert.deepEqual(fieldWidgets(loader, "10").map((w) => w.name), ["text", "unet_name"]);
});

test("targets are added to the queued config and dropped from plain fields", () => {
    const { root } = workflow();
    const config = { x: { fields: [
        { node: "10", input: "unet_name", alias: "unet" },
        { node: "2", input: "seed", alias: "seed", targets: [{ node: "stale", input: "x" }] },
    ], entries: [] }, y: { fields: [], entries: [] } };
    const output = { 9: { class_type: "GraphGrid", inputs: { config: JSON.stringify(config) } } };
    addSubgraphTargets(output, root);
    const [unet, seed] = JSON.parse(output[9].inputs.config).x.fields;
    assert.deepEqual(unet.targets, [{ node: "10:20:21", input: "unet_name", class: "UNETLoader" }]);
    assert.equal(seed.targets, undefined);
});
