// Everything here reads LiteGraph or ComfyUI frontend internals. They change between frontend
// releases, so keep such access in this file.

// Bypassed (mode 4) and muted (mode 2) nodes are left out of the queued prompt.
export const MODE_MUTED = 2;
export const MODE_BYPASS = 4;

export function getLink(graph, id) {
    const links = graph?.links;
    return links instanceof Map ? links.get(id) : links?.[id];
}

// Node ids are numbers in older frontends and strings in newer ones.
export const nodeById = (graph, id) => graph?.getNodeById(Number(id)) ?? graph?.getNodeById(String(id)) ?? null;

export const isSubgraph = (n) => Boolean(n?.subgraph) || n?.isSubgraphNode?.() === true;

export const childNodes = (n) => n?.subgraph?.nodes ?? n?.subgraph?._nodes ?? [];

// Subgraph nodes are marked virtual because they vanish from the queued prompt, but their widgets
// still reach the nodes inside. Reroutes, Notes and the legacy Primitive node are virtual and are not.
export const isEditorOnly = (n) => Boolean(n.isVirtualNode) && !isSubgraph(n);

export const isMutedOrBypassed = (n) => n.mode === MODE_MUTED || n.mode === MODE_BYPASS;

export const isLegacyPrimitive = (n) => Boolean(n?.isVirtualNode) && n.type === "PrimitiveNode";

// The links leaving one of a subgraph's inputs, each as the inner node and input it reaches.
export function subgraphInputTargets(n, slot) {
    const sg = n.subgraph;
    const out = [];
    for (const id of sg?.inputs?.[slot]?.linkIds ?? []) {
        const link = getLink(sg, id);
        const node = link && nodeById(sg, link.target_id);
        const input = node?.inputs?.[link.target_slot];
        if (node && input) out.push({ node, slot: link.target_slot, input });
    }
    return out;
}

export const widgetName = (input) => input.widget?.name ?? input.name;
