// The first screen: pinned and recent notes.
import { icon } from "./icons.js";
import { gist } from "./text.js";

/** "Just now", "5 minutes ago", "Yesterday" or a date. */
export function when(time, now = Date.now(), lang) {
  const min = Math.floor((now - time) / 60e3), words = new Intl.RelativeTimeFormat(lang, { numeric: "auto" }), day = (t) => new Date(t).setHours(0, 0, 0, 0), days = Math.round((day(now) - day(time)) / 864e5);
  if (min < 1) return "Just now"; if (min < 60) return words.format(-min, "minute"); if (!days) return words.format(-Math.floor(min / 60), "hour");
  if (days < 7) { const s = words.format(-days, "day"); return s[0].toUpperCase() + s.slice(1); }
  return new Date(time).toLocaleDateString(lang, { day: "numeric", month: "short", ...(new Date(time).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
}
/** The same in a few letters, for the sidebar: "now", "5m", "3h", "2d" or a date. */
export function brief(time, now = Date.now(), lang) {
  const min = Math.floor((now - time) / 60e3), day = (t) => new Date(t).setHours(0, 0, 0, 0), days = Math.round((day(now) - day(time)) / 864e5), old = new Date(time).getFullYear() !== new Date(now).getFullYear();
  return min < 1 ? "now" : min < 60 ? `${min}m` : !days ? `${Math.floor(min / 60)}h` : days < 7 ? `${days}d` : new Date(time).toLocaleDateString(lang, old ? { month: "short", year: "numeric" } : { day: "numeric", month: "short" });
}
const make = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

/** `c` gives { open(path), pin(path), menu(path, event), create(), search() }. Notes are { path, title, folder, text, time }. */
export function makeHome(el, c) {
  const search = make("button", { type: "button", className: "find", onclick: c.search }, icon("search"), "Search your notes"), fresh = make("button", { type: "button", className: "filled", onclick: () => c.create() }, icon("edit"), "New entry");
  const lists = make("div"); el.append(make("div", { className: "inner" }, make("div", { className: "top" }, search, fresh), lists));
  const card = (n, pinned) => {
    const go = make("button", { type: "button", className: "go", onclick: () => c.open(n.path) }, make("b", { textContent: n.title }), make("p", { textContent: gist(n.text, n.title) }), make("small", { textContent: [when(n.time), n.folder].filter(Boolean).join(" · ") }));
    const pin = make("button", { type: "button", className: "round pin", title: pinned ? "Unpin" : "Pin", ariaLabel: `${pinned ? "Unpin" : "Pin"} ${n.title}`, ariaPressed: String(pinned), onclick: () => c.pin(n.path) }, icon(pinned ? "keep_fill" : "keep"));
    const a = make("article", { oncontextmenu: (e) => { e.preventDefault(); c.menu(n.path, e); } }, go, pin); a.dataset.path = n.path; return a;
  };
  return { draw(notes, pins) {
    const kept = pins.map((p) => notes.find((n) => n.path === p)).filter(Boolean), recent = notes.filter((n) => !pins.includes(n.path)).sort((a, b) => b.time - a.time).slice(0, 12), out = [];
    // Redrawing must not lose the keyboard's place.
    const was = el.contains(document.activeElement) && document.activeElement.closest("article")?.dataset.path, onPin = document.activeElement?.classList.contains("pin");
    for (const [name, list, pinned] of [["Pinned", kept, true], ["Recent", recent, false]]) if (list.length) out.push(make("h2", { textContent: name }), make("div", { className: "cards" }, ...list.map((n) => card(n, pinned))));
    if (!out.length) out.push(make("p", { className: "none", textContent: "Your notes will show up here. Start with a new entry." }));
    lists.replaceChildren(...out);
    if (was) [...lists.querySelectorAll("article")].find((a) => a.dataset.path === was)?.querySelector(onPin ? ".pin" : ".go").focus();
  } };
}
