import { app } from "../../../scripts/app.js";
import { api } from "../../../scripts/api.js";
import { cellCount, normalizeSection, parseConfig } from "./config.js";
import { h, injectCss, makeSortable } from "./dom.js";
import { fieldWidgets, getLoraFiles, nodeByPath, pathTitle, setLoraFiles, upstreamNodes, widgetInfo } from "./graph.js";
import { entryLabel, has, TOKEN } from "./labels.js";

const RESERVED_ALIASES = new Set(["auto", "index", "__proto__", "constructor", "prototype"]);
const MAX_FILL = 1000;
const MAX_ENTRIES = 256;
const MANY_CELLS = 64;

async function loadLoraFiles() {
    if (getLoraFiles()) return getLoraFiles();
    try {
        const info = await (await api.fetchApi("/object_info/LoraLoader")).json();
        setLoraFiles(info?.LoraLoader?.input?.required?.lora_name?.[0] ?? []);
    } catch {
        setLoraFiles([]);
    }
    return getLoraFiles();
}

function globRegex(pattern) {
    const esc = pattern.replace(/\//g, "\\").replace(/[.+^${}()|\\]/g, "\\$&")
        .replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp("^" + esc + "$", "i");
}

function moveItem(list, from, to) {
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return false;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    return true;
}

function axisLine(name, sec) {
    if (!sec.entries.length) return h("div", { class: "gg-mini-line" }, h("b", {}, `${name} `), "none");
    const fields = sec.fields.map((f) => f.alias).join(", ") || "-";
    const labels = sec.entries.map((e, i) => entryLabel(sec, e, i) || `#${i + 1}`).join(" · ");
    return h("div", { class: "gg-mini-line", title: `${fields}\n${labels.replaceAll(" · ", "\n")}` },
        h("b", {}, `${name} `), `${sec.entries.length} × ${fields}: `, h("span", { class: "gg-mini-dim" }, labels));
}

export function renderSummary(el, cfg) {
    if (cfg.error) {
        el.replaceChildren(h("div", { class: "gg-mini-line gg-err" }, `Grid config is unreadable: ${cfg.error}`));
        return;
    }
    if (!cfg.x.entries.length && !cfg.y.entries.length) {
        el.replaceChildren(h("div", { class: "gg-mini-line" }, "No grid yet. Click Edit grid."));
        return;
    }
    el.replaceChildren(axisLine("X", cfg.x), axisLine("Y", cfg.y),
        h("div", { class: "gg-mini-line gg-mini-dim" }, `${cellCount(cfg)} cells`));
}

// ---------- editor ----------

export function openEditor(plot, configWidget, onSave) {
    injectCss();
    const graph = plot.graph ?? app.graph;
    const cfg = parseConfig(configWidget.value);
    const loadError = cfg.error;
    delete cfg.error;
    const dialog = h("dialog", { class: "gg-dialog" });
    const body = h("div", { class: "gg-body" });
    const total = h("span", { class: "gg-help" });
    const candidates = upstreamNodes(plot, graph);
    // Cleared on every render, since the LoRA list can arrive after the dialog opens.
    const infoCache = new Map();
    const fieldInfo = (f) => {
        const key = `${f?.node}|${f?.input}`;
        if (!infoCache.has(key)) infoCache.set(key, widgetInfo(graph, f));
        return infoCache.get(key);
    };

    const snapshot = JSON.stringify(cfg);
    const close = () => { dialog.close(); dialog.remove(); };
    const cancel = () => {
        if (JSON.stringify(cfg) !== snapshot && !confirm("Discard your changes to the grid?")) return;
        close();
    };
    const save = () => {
        if (loadError && !confirm("The stored grid config could not be read. Replace it with this grid?")) return;
        for (const f of [...cfg.x.fields, ...cfg.y.fields]) delete f.targets;
        configWidget.value = JSON.stringify(cfg);
        configWidget.callback?.(configWidget.value);
        onSave(cfg);
        try {
            plot.graph?.setDirtyCanvas?.(true, true);
            app.extensionManager?.workflow?.activeWorkflow?.changeTracker?.checkState?.();
        } catch { /* change tracking is best effort */ }
        close();
    };

    function refreshTotal() {
        const n = cellCount(cfg);
        total.textContent = n > MANY_CELLS ? `${n} cells; each one is a full sampler run` : `${n} cells`;
        total.classList.toggle("gg-warn", n > MANY_CELLS);
    }

    const cellView = h("div", { class: "gg-sec" });
    const pick = { x: 0, y: 0 };

    // The backend's order: column overrides, then row overrides, {v} being the value before each one.
    function cellValues() {
        const out = new Map();
        for (const key of ["x", "y"]) {
            const sec = cfg[key];
            const entry = sec.entries[pick[key]];
            if (!entry) continue;
            for (const f of sec.fields) {
                let v = entry.values?.[f.alias];
                if (v === "" || v == null) continue;
                if (v === '""') v = "";
                const id = `${f.node}|${f.input}`;
                const before = out.has(id) ? out.get(id).value : fieldInfo(f).current;
                if (typeof before === "string") v = String(v).replaceAll("{v}", before);
                out.set(id, { field: f, value: v });
            }
        }
        return [...out.values()];
    }

    function renderCell() {
        const select = (key) => {
            const sec = cfg[key];
            if (!sec.entries.length) return h("span", { class: "gg-help" }, "none");
            pick[key] = Math.min(pick[key], sec.entries.length - 1);
            const sel = h("select", { onchange: (ev) => { pick[key] = Number(ev.target.value); renderCell(); } },
                sec.entries.map((e, i) => h("option", { value: i }, `${i + 1}: ${entryLabel(sec, e, i) || "(no label)"}`)));
            sel.value = String(pick[key]);
            return sel;
        };
        const rows = cellValues().map(({ field, value }) => h("tr", {},
            h("td", { class: "gg-cell-key" }, `${fieldInfo(field).title} › ${field.input}`),
            h("td", {}, h("div", { class: "gg-cell-val" }, String(value)))));
        cellView.replaceChildren(
            h("h4", {}, "Cell preview", h("span", { class: "gg-count" }, "what one cell will use")),
            h("div", { class: "gg-row" }, "Column", select("x"), "Row", select("y")),
            rows.length ? h("table", { class: "gg-table" }, rows) : h("div", { class: "gg-help" }, "This cell changes nothing."));
    }

    let jsonOpen = false;
    let jsonNote = "";

    function copyText(text, textarea, note) {
        const fallback = () => {
            // Pages served over plain http have no clipboard API.
            textarea.focus();
            textarea.select();
            note.textContent = document.execCommand("copy") ? "Copied." : "Select the text and copy it with Ctrl+C.";
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).then(() => { note.textContent = "Copied."; }, fallback);
        } else {
            fallback();
        }
    }

    function jsonPanel() {
        const text = JSON.stringify(cfg, null, 2);
        const ta = h("textarea", { class: "gg-json", spellcheck: "false" }, text);
        const note = h("span", { class: "gg-help" }, jsonNote);
        const apply = () => {
            let c;
            try {
                c = JSON.parse(ta.value);
                if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("expected an object with x and y");
            } catch (e) {
                note.textContent = `Not valid: ${e.message}`;
                note.classList.add("gg-err");
                return;
            }
            cfg.x = normalizeSection(c.x);
            cfg.y = normalizeSection(c.y);
            const missing = [...cfg.x.fields, ...cfg.y.fields].filter((f) => !nodeByPath(graph, f.node)).length;
            jsonNote = missing ? `Applied. ${missing} field(s) point at nodes this workflow doesn't have; they're shown in red.`
                : "Applied.";
            render();
        };
        return h("div", { class: "gg-sec" },
            h("h4", {}, "Grid as JSON", h("span", { class: "gg-count" }, "copy it, or paste one and apply")),
            ta,
            h("div", { class: "gg-row", style: "margin-top: 8px" },
                h("button", { onclick: () => copyText(ta.value, ta, note) }, "Copy"),
                h("button", { onclick: apply }, "Apply"),
                h("button", { onclick: () => { jsonOpen = false; jsonNote = ""; render(); } }, "Close"),
                note));
    }

    function render() {
        infoCache.clear();
        const scroll = body.scrollTop;
        const kids = [section("x", "Columns (X)"), section("y", "Rows (Y)"), cellView];
        if (jsonOpen) kids.unshift(jsonPanel());
        if (loadError) {
            kids.unshift(h("div", { class: "gg-err" }, `The stored grid config could not be read (${loadError}); `
                + "saving will replace it."));
        }
        if (!candidates.length) {
            kids.unshift(h("div", { class: "gg-err" }, "Connect the image input first; fields come from the nodes that feed it."));
        }
        renderCell();
        body.replaceChildren(...kids);
        body.scrollTop = scroll;
        refreshTotal();
    }

    function uniqueAlias(fields, base) {
        let clean = String(base).replace(/[^\w]+/g, "_").replace(/^_+|_+$/g, "") || "field";
        if (RESERVED_ALIASES.has(clean)) clean = `${clean}_field`;
        let alias = clean;
        let i = 2;
        while (fields.some((f) => f.alias === alias)) alias = `${clean}_${i++}`;
        return alias;
    }

    const renameToken = (template, from, to) =>
        template ? template.replace(TOKEN, (m, key, spec) => (key.trim() === from ? `{${to}${spec != null ? ":" + spec : ""}}` : m))
            : template;

    function section(key, title) {
        const sec = cfg[key];
        const noun = key === "x" ? "column" : "row";
        const wrap = h("div", { class: "gg-sec" });
        const previews = [];

        const updatePreviews = () => {
            sec.entries.forEach((e, i) => {
                if (previews[i]) previews[i].textContent = "→ " + (entryLabel(sec, e, i) || "(no label)");
            });
            refreshTotal();
            renderCell();
        };

        // fields
        const nodeSel = h("select", {}, h("option", { value: "" }, "node…"),
            candidates.map((c) => h("option", { value: c.path }, `${pathTitle(graph, c.path)} #${c.path}`)));
        const inputSel = h("select", {}, h("option", { value: "" }, "field…"));
        nodeSel.onchange = () => {
            const n = nodeByPath(graph, nodeSel.value);
            inputSel.replaceChildren(h("option", { value: "" }, "field…"),
                ...(n ? fieldWidgets(n, nodeSel.value).map((w) => h("option", { value: w.name }, w.name)) : []));
        };
        const addField = h("button", { onclick: () => {
            if (!nodeSel.value || !inputSel.value) return;
            const target = nodeByPath(graph, nodeSel.value);
            sec.fields.push({ node: String(nodeSel.value), input: inputSel.value,
                class: target?.comfyClass ?? target?.type,
                alias: uniqueAlias(sec.fields, inputSel.value.replace(/_model$|_name$/, "")) });
            render();
        } }, "+ add field");

        const chips = sec.fields.map((f, fi) => {
            const info = fieldInfo(f);
            const alias = h("input", { value: f.alias, title: `Name used in label templates, like {${f.alias}}`,
                onchange: (ev) => {
                    const next = uniqueAlias(sec.fields.filter((x) => x !== f), ev.target.value || f.input);
                    if (next === f.alias) { render(); return; }
                    for (const e of sec.entries) {
                        if (has(e.values, f.alias)) {
                            e.values[next] = e.values[f.alias];
                            delete e.values[f.alias];
                        }
                        e.label = renameToken(e.label, f.alias, next);
                    }
                    sec.label = renameToken(sec.label, f.alias, next);
                    f.alias = next;
                    render();
                } });
            const handle = h("span", { class: "gg-handle", title: "Drag to reorder" }, "⠿");
            const chip = h("span", { class: "gg-chip", title: info.missing ? "This node or widget no longer exists" : "" },
                handle, h("span", { class: info.missing ? "gg-err" : "" }, `${info.title} › ${f.input}`), "as", alias,
                h("button", { class: "gg-icon", title: "Remove field", onclick: () => {
                    if (sec.fields.length === 1 && sec.entries.length
                        && !confirm(`Removing the last field also removes all ${sec.entries.length} ${noun}s. Continue?`)) return;
                    sec.fields.splice(fi, 1);
                    for (const e of sec.entries) delete e.values?.[f.alias];
                    if (!sec.fields.length) sec.entries = [];
                    render();
                } }, "✕"));
            makeSortable(chip, handle, fi, `${key}-fields`, (from, to) => { if (moveItem(sec.fields, from, to)) render(); });
            return chip;
        });

        const datalists = sec.fields.map((f, fi) => {
            const info = fieldInfo(f);
            return info.kind === "combo"
                ? h("datalist", { id: `gg-dl-${key}-${fi}` }, info.options.map((o) => h("option", { value: o }))) : null;
        });

        // entries table
        const table = h("table", { class: "gg-table" },
            h("tr", {}, h("th", {}, "#"), h("th", {}, "label"), sec.fields.map((f) => h("th", {}, f.alias)), h("th", {})));

        sec.entries.forEach((entry, ei) => {
            entry.values = entry.values || {};
            const preview = h("span", { class: "gg-preview" });
            previews[ei] = preview;
            const labelIn = h("input", { value: entry.label || "", placeholder: "template", style: "width: 150px",
                oninput: (ev) => { entry.label = ev.target.value; updatePreviews(); } });
            const handle = h("span", { class: "gg-handle", title: "Drag to reorder" }, "⠿");
            const tr = h("tr", {},
                h("td", { class: "gg-idx" }, handle, ei + 1),
                h("td", {}, labelIn, preview),
                sec.fields.map((f, fi) => h("td", {}, valueEditor(f, entry, updatePreviews, datalists[fi]?.id))),
                h("td", { class: "gg-acts" },
                    h("button", { class: "gg-icon", title: "Duplicate", disabled: sec.entries.length >= MAX_ENTRIES, onclick: () => {
                        sec.entries.splice(ei + 1, 0, JSON.parse(JSON.stringify(entry)));
                        render();
                    } }, "⧉"),
                    h("button", { class: "gg-icon", title: "Remove", onclick: () => { sec.entries.splice(ei, 1); render(); } }, "−")));
            makeSortable(tr, handle, ei, `${key}-entries`, (from, to) => { if (moveItem(sec.entries, from, to)) render(); });
            table.append(tr);
        });

        const labelTpl = h("input", { value: sec.label, style: "width: 260px",
            oninput: (ev) => { sec.label = ev.target.value; updatePreviews(); } });

        const fillArea = h("div");
        const fillBtn = h("button", { disabled: !sec.fields.length, onclick: () => {
            fillArea.replaceChildren(fillPanel(sec, () => { fillArea.replaceChildren(); render(); }));
        } }, "Fill…");

        wrap.append(
            h("h4", {}, title, h("span", { class: "gg-count" }, `${sec.entries.length} ${noun}s`)),
            h("div", { class: "gg-row" }, chips, nodeSel, inputSel, addField),
            h("div", { class: "gg-row" }, "Label template", labelTpl,
                h("span", { class: "gg-help" }, "{auto} {index} {alias} {alias:name} {alias:.2f} {alias:.30} {alias:%}")),
            sec.fields.length ? h("div", { class: "gg-tablewrap" }, table)
                : h("div", { class: "gg-help" }, "Add a field to start, e.g. LoRA › strength_model."),
            h("div", { class: "gg-row", style: "margin-top: 8px" },
                h("button", { disabled: !sec.fields.length || sec.entries.length >= MAX_ENTRIES,
                    onclick: () => { sec.entries.push({ label: "", values: {} }); render(); } },
                    `+ ${noun}`),
                fillBtn,
                h("button", { disabled: !sec.entries.length, onclick: () => {
                    if (confirm(`Remove all ${sec.entries.length} ${noun}s?`)) { sec.entries = []; render(); }
                } }, "Clear")),
            fillArea,
            ...datalists.filter(Boolean),
        );
        updatePreviews();
        return wrap;
    }

    function valueEditor(f, entry, changed, listId) {
        const info = fieldInfo(f);
        const v = entry.values[f.alias] ?? "";
        const set = (val) => {
            if (val === "" || val == null) delete entry.values[f.alias];
            else entry.values[f.alias] = val;
            changed();
        };
        const hint = "blank = unchanged";
        if (info.kind === "combo") {
            return h("input", { list: listId, value: v, placeholder: hint, style: "width: 260px",
                oninput: (ev) => set(ev.target.value) });
        }
        if (info.kind === "number") {
            return h("input", { value: v, placeholder: hint, inputmode: "decimal", style: "width: 90px",
                oninput: (ev) => set(ev.target.value.trim()) });
        }
        if (info.kind === "boolean") {
            const sel = h("select", { onchange: (ev) => set(ev.target.value) },
                h("option", { value: "" }, "unchanged"), h("option", { value: "true" }, "true"), h("option", { value: "false" }, "false"));
            sel.value = String(v);
            return sel;
        }
        return h("textarea", { rows: 2, placeholder: `${hint}; {v} = current text`, oninput: (ev) => set(ev.target.value) }, v);
    }

    function fillPanel(sec, done) {
        const fieldSel = h("select", {}, sec.fields.map((f) => h("option", { value: f.alias }, f.alias)));
        const inputs = h("span", { class: "gg-row", style: "margin: 0" });
        const status = h("span", { class: "gg-help" });
        // getValues returns the values, or a string saying why there are none.
        let getValues = () => [];
        const count = () => {
            const v = getValues();
            status.textContent = typeof v === "string" ? v : `${v.length} values`;
        };

        const build = () => {
            const info = fieldInfo(sec.fields.find((x) => x.alias === fieldSel.value));
            inputs.replaceChildren();
            if (info.kind === "number") {
                const cur = Number.isFinite(Number(info.current)) ? Number(info.current) : 0;
                const integer = info.integer || Number.isInteger(cur);
                const step0 = integer ? 1 : 0.1;
                const a = h("input", { value: String(cur), style: "width: 80px", oninput: count });
                const b = h("input", { value: String(+(cur + 4 * step0).toFixed(6)), style: "width: 80px", oninput: count });
                const s = h("input", { value: String(step0), style: "width: 70px", oninput: count });
                inputs.append("from", a, "to", b, "step", s);
                getValues = () => {
                    const x = Number(a.value), y = Number(b.value), st = Math.abs(Number(s.value)) * (y >= x ? 1 : -1);
                    if (!isFinite(x) || !isFinite(y) || !st) return "enter from, to and step";
                    // The small epsilon keeps 0.6..1.0 step 0.2 from losing its end point to float error.
                    const n = Math.floor((y - x) / st + 1e-9) + 1;
                    if (n > MAX_FILL) return `over ${MAX_FILL} values`;
                    const vals = Array.from({ length: Math.max(n, 0) }, (_, i) => {
                        const v = x + i * st;
                        return String(info.integer ? Math.round(v) : +v.toFixed(6));
                    });
                    return [...new Set(vals)];
                };
            } else if (info.kind === "combo") {
                const cur = String(info.current ?? "");
                const sep = Math.max(cur.lastIndexOf("/"), cur.lastIndexOf("\\"));
                const p = h("input", { value: sep >= 0 ? `${cur.slice(0, sep + 1)}*` : "", style: "width: 300px",
                    oninput: count, placeholder: "wildcard, e.g. *epoch[468]*" });
                inputs.append("matching", p);
                getValues = () => {
                    if (!p.value.trim()) return "type a wildcard";
                    let re;
                    try { re = globRegex(p.value.trim()); } catch { return "invalid wildcard"; }
                    const hits = info.options.filter((o) => re.test(String(o).replace(/\//g, "\\")))
                        .sort((m, n) => String(m).localeCompare(String(n), undefined, { numeric: true }));
                    return hits.length > MAX_FILL ? `over ${MAX_FILL} values` : hits;
                };
            } else if (info.kind === "boolean") {
                inputs.append("true and false");
                getValues = () => ["true", "false"];
            } else {
                const t = h("textarea", { rows: 4, placeholder: "one value per line; {v} = current text", oninput: count });
                inputs.append(t);
                getValues = () => {
                    const lines = t.value.split("\n").map((v) => v.trim()).filter(Boolean);
                    return lines.length > MAX_FILL ? `over ${MAX_FILL} values` : lines;
                };
            }
            count();
        };
        fieldSel.onchange = build;
        build();

        const apply = (mode) => {
            const alias = fieldSel.value;
            const values = getValues();
            if (typeof values === "string" || !values.length) { count(); return; }
            const next = mode === "cross" && sec.entries.length
                ? sec.entries.flatMap((e) => values.map((v) => ({ ...e, values: { ...e.values, [alias]: v } })))
                : mode === "prepend"
                    ? values.map((v) => ({ label: "", values: { [alias]: v } })).concat(sec.entries)
                    : sec.entries.concat(values.map((v) => ({ label: "", values: { [alias]: v } })));
            if (next.length > MAX_ENTRIES) {
                status.textContent = `that makes ${next.length} entries; the limit is ${MAX_ENTRIES}`;
                return;
            }
            sec.entries = next;
            done();
        };
        return h("div", { class: "gg-fill" }, "Fill", fieldSel, inputs, status,
            h("button", { onclick: () => apply("append"), title: "Add one entry per value at the end" }, "Append"),
            h("button", { onclick: () => apply("prepend"), title: "Add one entry per value at the start" }, "Prepend"),
            h("button", { onclick: () => apply("cross"), title: "Every existing entry times every value" }, "Cross with existing"),
            h("button", { onclick: () => done() }, "Cancel"));
    }

    dialog.append(h("div", { class: "gg-wrap" },
        h("div", { class: "gg-head" }, h("h3", {}, "Graph Grid"),
            h("button", { title: "Copy or paste the whole grid as JSON",
                onclick: () => { jsonOpen = !jsonOpen; jsonNote = ""; render(); body.scrollTop = 0; } }, "JSON…"),
            h("button", { title: "Swap rows and columns", onclick: () => { [cfg.x, cfg.y] = [cfg.y, cfg.x]; render(); } }, "⇄ swap X/Y"),
            h("button", { class: "gg-icon", title: "Close without saving", onclick: cancel }, "✕")),
        body,
        h("div", { class: "gg-foot" }, total, h("span", { style: "flex: 1" }),
            h("button", { onclick: cancel }, "Cancel"),
            h("button", { class: "gg-primary", onclick: save }, "Save"))));
    dialog.addEventListener("cancel", (ev) => { ev.preventDefault(); cancel(); });
    document.body.append(dialog);
    render();
    dialog.showModal();
    if (!getLoraFiles()) loadLoraFiles().then(() => { if (dialog.open) render(); });
    return dialog;
}
