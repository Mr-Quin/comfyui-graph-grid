export const FILE_EXT = /\.(safetensors|ckpt|pt|pth|bin|gguf|sft)$/i;
export const TOKEN = /\{([^{}:]+)(?::([^{}]*))?\}/g;
const NUMBER = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const MAX_DECIMALS = 20;
const MAX_CUT = 500;

// The label grammar, mirrored in core.py; tests/label_cases.json holds the cases both must pass.

export const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj ?? {}, key);
export const basename = (s) => String(s).replace(/\//g, "\\").split("\\").pop().replace(FILE_EXT, "");
export const asNumber = (v) => {
    const s = String(v ?? "").trim();
    const n = NUMBER.test(s) ? Number(s) : NaN;
    return Number.isFinite(n) ? n : null;
};
const numberText = (v) => {
    const s = String(v).trim();
    if (/^[-+]?\d+$/.test(s)) return BigInt(s).toString();
    const n = Number(s);
    return Number.isInteger(n) && Math.abs(n) < 1e21 ? BigInt(n).toString() : String(n);
};
const cutChars = (s, n) => Array.from(String(s)).slice(0, n).join("");

export function autoText(value) {
    const s = String(value);
    if (s === '""') return "(empty)";
    if (FILE_EXT.test(s)) return basename(s);
    const n = asNumber(s);
    if (n !== null) return numberText(s);
    const t = s.replaceAll("{v}", "").replace(/^[,\s]+|[,\s]+$/g, "");
    return Array.from(t).length <= 30 ? t : cutChars(t, 27) + "...";
}

export function formatValue(value, spec) {
    spec = (spec ?? "").trim();
    if (!spec) return String(value);
    if (spec === "name") return basename(value);
    const n = asNumber(value);
    const cut = spec.match(/^\.(\d+)$/);
    if (cut && n === null) return cutChars(value, Math.min(Number(cut[1]), MAX_CUT));
    if (n !== null) {
        const fixed = spec.match(/^\.(\d+)f$/);
        if (fixed) return Math.abs(n) >= 1e21 ? numberText(value) : n.toFixed(Math.min(Number(fixed[1]), MAX_DECIMALS));
        if (spec === "g") return numberText(value);
        if (spec === "%") return `${Math.floor(n * 100 + 0.5)}%`;
    }
    return String(value);
}

function setValues(values) {
    return Object.fromEntries(Object.entries(values || {}).filter(([, v]) => v !== "" && v != null));
}

export function renderLabel(template, values, fields, index) {
    const set = setValues(values);
    return (template || "{auto}").replace(TOKEN, (_, key, spec) => {
        key = key.trim();
        if (key === "auto") return fields.filter((f) => has(set, f.alias)).map((f) => autoText(set[f.alias])).join(" ");
        if (key === "index") return String(index);
        return has(set, key) ? formatValue(set[key], spec) : "";
    }).replace(/\s+/g, " ").trim();
}

export const entryLabel = (sec, e, i) => renderLabel(e.label || sec.label, e.values, sec.fields, i + 1);
