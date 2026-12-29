export function h(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "class") e.className = v;
        else if (k === "style") e.style.cssText = v;
        else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
        else if (k === "value") e.value = v;
        else e.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : String(kid));
    return e;
}

const CSS = `
.gg-dialog { width: min(1200px, 96vw); height: 88vh; max-height: 88vh; padding: 0; overflow: hidden;
  border: 1px solid var(--border-color, #444); border-radius: 8px;
  background: var(--comfy-menu-bg, #202020); color: var(--fg-color, #ddd); font: 13px sans-serif; }
.gg-dialog::backdrop { background: rgba(0,0,0,.55); }
.gg-wrap { display: flex; flex-direction: column; height: 100%; }
.gg-head, .gg-foot { flex: none; display: flex; align-items: center; gap: 8px; padding: 10px 14px; }
.gg-head { border-bottom: 1px solid var(--border-color, #444); }
.gg-foot { border-top: 1px solid var(--border-color, #444); }
.gg-head h3 { margin: 0; font-size: 15px; flex: 1; }
.gg-body { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 12px 14px;
  display: flex; flex-direction: column; gap: 18px; scrollbar-gutter: stable; }
.gg-sec { border: 1px solid var(--border-color, #444); border-radius: 6px; padding: 10px; }
.gg-sec h4 { margin: 0 0 8px; font-size: 14px; display: flex; gap: 8px; align-items: center; }
.gg-sec h4 .gg-count { font-weight: normal; opacity: .7; }
.gg-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
.gg-chip { display: inline-flex; gap: 4px; align-items: center; padding: 3px 6px; border-radius: 12px;
  background: var(--comfy-input-bg, #2a2a2a); border: 1px solid var(--border-color, #444); }
.gg-chip input { width: 90px; }
.gg-dialog input, .gg-dialog select, .gg-dialog textarea { background: var(--comfy-input-bg, #2a2a2a);
  color: var(--input-text, #ddd); border: 1px solid var(--border-color, #555); border-radius: 4px; padding: 3px 5px;
  font: inherit; box-sizing: border-box; }
.gg-dialog textarea { width: 100%; min-width: 200px; resize: vertical; }
.gg-dialog button { background: var(--comfy-input-bg, #333); color: inherit; border: 1px solid var(--border-color, #555);
  border-radius: 4px; padding: 3px 8px; cursor: pointer; font: inherit; }
.gg-dialog button:hover:not(:disabled) { filter: brightness(1.25); }
.gg-dialog button:disabled { opacity: .45; cursor: default; }
.gg-dialog button.gg-primary { background: #2a6fdb; border-color: #2a6fdb; color: #fff; }
.gg-dialog button.gg-icon { padding: 1px 6px; }
.gg-tablewrap { overflow-x: auto; }
.gg-table { border-collapse: collapse; width: 100%; table-layout: auto; }
.gg-table th, .gg-table td { border-bottom: 1px solid var(--border-color, #3a3a3a); padding: 4px; vertical-align: top; text-align: left; }
.gg-table th { font-weight: 600; white-space: nowrap; }
.gg-table td.gg-idx { opacity: .6; width: 34px; white-space: nowrap; }
.gg-table td.gg-acts { white-space: nowrap; width: 1%; }
.gg-handle { cursor: grab; user-select: none; opacity: .6; padding-right: 4px; }
.gg-handle:hover { opacity: 1; }
.gg-table tr.gg-dragging, .gg-chip.gg-dragging { opacity: .35; }
.gg-table tr.gg-over-before td { box-shadow: inset 0 2px 0 #2a6fdb; }
.gg-table tr.gg-over-after td { box-shadow: inset 0 -2px 0 #2a6fdb; }
.gg-chip.gg-over-before { box-shadow: -3px 0 0 #2a6fdb; }
.gg-chip.gg-over-after { box-shadow: 3px 0 0 #2a6fdb; }
.gg-dialog textarea.gg-json { width: 100%; min-height: 220px; font-family: ui-monospace, monospace; font-size: 12px; }
.gg-cell-key { white-space: nowrap; opacity: .8; width: 1%; }
.gg-cell-val { white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, monospace; font-size: 12px; }
.gg-preview { display: block; font-size: 11px; opacity: .65; margin-top: 2px; min-height: 14px; }
.gg-help { font-size: 11px; opacity: .65; }
.gg-fill { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 8px; margin-top: 8px;
  border: 1px dashed var(--border-color, #555); border-radius: 6px; }
.gg-err { color: #ff8080; }
.gg-warn { color: #f5b041; opacity: 1; }
.gg-mini { font: 11px sans-serif; color: var(--fg-color, #ddd); padding: 2px 4px; height: 54px;
  overflow: hidden; box-sizing: border-box; }
.gg-mini-line { line-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gg-mini-dim { opacity: .7; }
.gg-bar { height: 6px; margin-top: 4px; border-radius: 3px; background: var(--comfy-input-bg, #333); overflow: hidden; }
.gg-bar > div { height: 100%; background: #2a6fdb; transition: width .2s; }
`;

export function injectCss() {
    if (document.getElementById("gg-css")) return;
    document.head.append(h("style", { id: "gg-css" }, CSS));
}

// Only the handle makes the element draggable, so text selection in the inputs keeps working.
export function makeSortable(el, handle, index, group, onMove) {
    handle.addEventListener("mousedown", () => {
        el.draggable = true;
        window.addEventListener("mouseup", () => { el.draggable = false; }, { once: true });
    });
    el.addEventListener("dragstart", (ev) => {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", JSON.stringify({ group, index }));
        el.classList.add("gg-dragging");
    });
    el.addEventListener("dragend", () => {
        el.draggable = false;
        el.classList.remove("gg-dragging");
    });
    const side = (ev) => {
        const r = el.getBoundingClientRect();
        return el.tagName === "TR" ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
    };
    const clear = () => el.classList.remove("gg-over-before", "gg-over-after");
    el.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        clear();
        el.classList.add(side(ev) ? "gg-over-after" : "gg-over-before");
    });
    el.addEventListener("dragleave", clear);
    el.addEventListener("drop", (ev) => {
        ev.preventDefault();
        clear();
        let data;
        try { data = JSON.parse(ev.dataTransfer.getData("text/plain")); } catch { return; }
        if (data.group !== group || !Number.isInteger(data.index)) return;
        let to = index + (side(ev) ? 1 : 0);
        if (data.index < to) to -= 1;
        onMove(data.index, to);
    });
}

export function hideWidget(w) {
    w.hidden = true;
    w.options = { ...(w.options || {}), hidden: true };
    w.computeSize = () => [0, -4];
    if (w.element) w.element.style.display = "none";
    if (w.inputEl) w.inputEl.style.display = "none";
}
