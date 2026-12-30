// Finding notes, folders and actions as you type.
import { icon } from "./icons.js";

const wordsOf = (q) => [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))];
/** How well a name fits: whole, from the start, from the start of a word, anywhere, or not at all (0). */
function fit(name, q) {
  const n = name.toLowerCase();
  return n === q ? 100 : n.startsWith(q) ? 80 : n.split(/[\s\-_/.,(]+/).some((w) => w.startsWith(q)) ? 60 : n.includes(q) ? 40 : 0;
}
/** Every word has to appear in the name or the text. `list` is { title, lower?, time? }; best first. */
export function rank(query, list) {
  const words = wordsOf(query), q = query.trim().toLowerCase().replace(/\s+/g, " "); if (!words.length) return [];
  const out = [];
  for (const x of list) {
    const each = words.map((w) => fit(x.title, w) || (x.lower?.includes(w) ? 10 : 0)); if (each.includes(0)) continue;
    out.push([fit(x.title, q) * 2 + each.reduce((a, b) => a + b) / words.length + (x.lower?.includes(q) ? 5 : 0), x]);
  }
  return out.sort((a, b) => b[0] - a[0] || (b[1].time || 0) - (a[1].time || 0)).map(([, x]) => x);
}
/** Where the text matches, or null if only the name does. */
export function where(query, lower) {
  const q = query.trim().toLowerCase(), tries = [q, ...wordsOf(q)];
  for (const t of tries) { const at = t ? lower.indexOf(t) : -1; if (at >= 0) return { at, length: t.length }; }
  return null;
}
/** The words around a match, on one line. */
export function snippet(text, hit) {
  if (!hit) return "";
  const a = text.lastIndexOf("\n", hit.at - 1) + 1, z = text.indexOf("\n", hit.at), start = Math.max(a, hit.at - 40), end = Math.min(z < 0 ? text.length : z, hit.at + 120);
  return (start > a ? "…" : "") + text.slice(start, end).replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/^[#>\s]+/, "").trim();
}
/** Splits text into [part, matched] pieces. */
export function marked(text, query) {
  const words = wordsOf(query).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length ? text.split(new RegExp(`(${words.join("|")})`, "gi")).map((p, i) => [p, i % 2 === 1]).filter(([p]) => p) : [[text, false]];
}

/** `c` gives { notes(), folders(), actions(), openNote(path, query), openFolder(path) }. */
export function makeFinder(d, c) {
  const input = document.createElement("input"), list = document.createElement("div"), head = document.createElement("div");
  Object.assign(input, { type: "text", placeholder: "Search notes, folders and actions", ariaLabel: "Search", autocomplete: "off", spellcheck: false }); input.setAttribute("autocapitalize", "off"); input.setAttribute("role", "combobox"); input.setAttribute("aria-controls", "found"); input.ariaExpanded = "true";
  list.id = "found"; list.role = "listbox"; list.ariaLabel = "Results"; head.className = "box"; head.append(icon("search"), input); d.append(head, list);
  let notes = null, shown = [], at = 0, visit = 0;
  const point = (i) => {
    at = shown.length ? (i + shown.length) % shown.length : 0;
    shown.forEach((s, j) => { s.el.ariaSelected = String(j === at); }); input.setAttribute("aria-activedescendant", shown[at]?.el.id || ""); shown[at]?.el.scrollIntoView({ block: "nearest" });
  };
  const choose = (i) => { const s = shown[i]; if (!s) return; d.close(); s.run(); };
  function draw() {
    const q = input.value.trim(), out = []; shown = [];
    const group = (name, rows) => {
      if (!rows.length) return;
      out.push(Object.assign(document.createElement("h3"), { textContent: name }));
      for (const r of rows) {
        const el = document.createElement("div"), main = document.createElement("div"), i = shown.length;
        const fill = (tag, text) => { const e = document.createElement(tag); for (const [p, hit] of marked(text, q)) e.append(hit ? Object.assign(document.createElement("mark"), { textContent: p }) : p); return e; };
        main.append(fill("b", r.title)); if (r.about) main.append(fill("small", r.about));
        el.id = "found" + i; el.role = "option"; el.append(icon(r.icon), main); if (r.side) el.append(Object.assign(document.createElement("i"), { textContent: r.side }));
        el.onpointermove = () => { if (at !== i) point(i); }; el.onclick = () => choose(i);
        shown.push({ el, run: r.run }); out.push(el);
      }
    };
    const note = (n) => ({ title: n.title, about: q ? snippet(n.text, where(q, n.lower)) : "", icon: "description", side: n.folder, run: () => c.openNote(n.path, q) });
    const act = c.actions(), dirs = c.folders();
    if (q) {
      group("Notes", rank(q, notes || []).slice(0, 40).map(note));
      group("Folders", rank(q, dirs).slice(0, 5).map((f) => ({ ...f, icon: "folder", run: () => c.openFolder(f.path) })));
      group("Actions", rank(q, act).slice(0, 5));
      if (!shown.length) out.push(Object.assign(document.createElement("p"), { textContent: notes ? `Nothing matches “${q}”.` : "Looking…" }));
    } else {
      group("Recent", [...(notes || [])].sort((a, b) => b.time - a.time).slice(0, 6).map(note)); group("Actions", act);
    }
    list.replaceChildren(...out); point(0); list.scrollTop = 0;
  }
  input.oninput = draw;
  d.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown") point(at + 1); else if (e.key === "ArrowUp") point(at - 1); else if (e.key === "Enter") choose(at); else return;
    e.preventDefault();
  };
  d.addEventListener("pointerdown", (e) => { if (e.target === d) d.close(); });
  return { async open() {
    if (d.open) return input.select();
    const mine = ++visit; notes = null; input.value = ""; d.showModal(); input.focus(); draw();
    const got = await c.notes(); if (mine !== visit || !d.open) return;
    // Keep the arrow keys' place if they've already been used.
    notes = got; const was = at; draw(); if (!input.value) point(was);
  } };
}
