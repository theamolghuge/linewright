// The small bar over selected text.
import { StateField, StateEffect, Prec } from "@codemirror/state";
import { showTooltip, ViewPlugin, keymap } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { byCommand } from "./commands.js";
import { icon } from "./icons.js";
import { mark, link, heading, active } from "./format.js";

const buttons = [["bold", "Bold", "format_bold", (s) => mark(s, 2), "B"], ["italic", "Italic", "format_italic", (s) => mark(s, 1), "I"], ["link", "Link", "link", link], ["h1", "Heading", "format_h1", (s) => heading(s, 1)], ["h2", "Smaller heading", "format_h2", (s) => heading(s, 2)]];
function apply(view, f) { const t = f(view.state); if (t) view.dispatch({ ...t, annotations: byCommand.of(true), userEvent: "input.format", scrollIntoView: true }); return true; }

const pressed = StateEffect.define(), dismiss = StateEffect.define();
const mac = /Mac|iP/.test(globalThis.navigator?.platform || ""), touch = globalThis.matchMedia?.("(pointer: coarse)").matches;
const create = (view) => {
  const dom = document.createElement("div"); dom.className = "format"; dom.role = "toolbar"; dom.ariaLabel = "Format";
  const all = buttons.map(([id, name, pic, f, key]) => {
    const b = document.createElement("button"); b.type = "button"; b.dataset.format = id; b.ariaLabel = name; b.title = key ? `${name} (${mac ? "⌘" : "Ctrl+"}${key})` : name; b.append(icon(pic));
    b.onpointerdown = b.onmousedown = (e) => e.preventDefault(); b.onclick = () => { apply(view, f); view.focus(); }; dom.append(b); return b;
  });
  const update = () => { const on = active(view.state); for (const b of all) b.ariaPressed = String(on[b.dataset.format]); };
  update(); return { dom, update, offset: { x: 0, y: 6 } };
};
const inCode = (state) => { for (let n = syntaxTree(state).resolveInner(state.selection.main.from, 1); n; n = n.parent) if (/Code/.test(n.name)) return true; return false; };
const bar = StateField.define({
  create: () => ({ on: false, down: false, tip: null }),
  update(v, tr) {
    let { on, down } = v;
    for (const e of tr.effects) { if (e.is(pressed)) down = e.value; if (e.is(dismiss)) on = false; }
    // Only for text the writer selected, not a search result or a gap to fill in.
    if (tr.docChanged) on = tr.isUserEvent("input.format"); else if (tr.selection) on = tr.isUserEvent("select") && !tr.isUserEvent("select.search");
    const s = tr.state.selection.main, show = on && !down && !s.empty && /\S/.test(tr.state.doc.sliceString(s.from, Math.min(s.to, s.from + 2000))) && !inCode(tr.state);
    if (on === v.on && down === v.down && !tr.docChanged && !tr.selection) return v;
    return { on, down, tip: show ? { pos: s.from, above: !touch, create } : null };
  },
  provide: (f) => showTooltip.from(f, (v) => v.tip),
});
/** Waits for the end of a drag, so the bar doesn't chase the pointer. */
const drag = ViewPlugin.define((view) => {
  const down = () => view.dispatch({ effects: pressed.of(true) }), up = () => setTimeout(() => { if (view.dom.isConnected && view.state.field(bar).down) view.dispatch({ effects: pressed.of(false) }); });
  view.contentDOM.addEventListener("pointerdown", down); for (const n of ["pointerup", "pointercancel"]) document.addEventListener(n, up);
  return { destroy() { view.contentDOM.removeEventListener("pointerdown", down); for (const n of ["pointerup", "pointercancel"]) document.removeEventListener(n, up); } };
});
export const selectionBar = [bar, drag, Prec.high(keymap.of([
  { key: "Mod-b", run: (v) => apply(v, buttons[0][3]) }, { key: "Mod-i", run: (v) => apply(v, buttons[1][3]) },
  { key: "Escape", run: (v) => !!v.state.field(bar).tip && (v.dispatch({ effects: dismiss.of(null) }), true) },
]))];
