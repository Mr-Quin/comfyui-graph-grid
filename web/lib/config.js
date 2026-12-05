export const EMPTY = () => ({ fields: [], entries: [], label: "{auto}" });

export function normalizeSection(s) {
    const sec = { ...EMPTY(), ...(s && typeof s === "object" ? s : {}) };
    sec.fields = Array.isArray(sec.fields) ? sec.fields.filter((f) => f && typeof f === "object") : [];
    sec.entries = (Array.isArray(sec.entries) ? sec.entries : []).filter((e) => e && typeof e === "object")
        .map((e) => ({ ...e, values: e.values && typeof e.values === "object" ? e.values : {} }));
    sec.label = typeof sec.label === "string" ? sec.label : "{auto}";
    return sec;
}

export function parseConfig(text) {
    try {
        const c = JSON.parse(text || "{}");
        if (!c || typeof c !== "object") throw new Error("not an object");
        return { x: normalizeSection(c.x), y: normalizeSection(c.y) };
    } catch (e) {
        return { x: EMPTY(), y: EMPTY(), error: String(e.message || e) };
    }
}

export const cellCount = (cfg) => Math.max(cfg.x.entries.length, 1) * Math.max(cfg.y.entries.length, 1);
