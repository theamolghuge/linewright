// The "/" menu: what each command is called and what it does to the text.
import { Annotation, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { autocompletion, acceptCompletion, completionStatus, startCompletion } from "@codemirror/autocomplete";
import { icon } from "./icons.js";
import { rank } from "./search.js";

/** Marks a change made by a command. "Forward only" lets these through: they remove only the command itself. */
export const byCommand = Annotation.define();

const day = () => new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
const time = () => new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
// `line` changes what kind of line this is, `own` goes on lines of its own, `put` goes where the cursor is, `app` is something the app does. | marks the cursor, or both ends of a selection.
export const commands = [
  ...[1, 2, 3, 4].map((n) => ({ group: "Turn into", name: `Heading ${n}`, icon: `format_h${n}`, keys: ["h" + n, "heading" + n], line: "#".repeat(n) + " " })),
  { group: "Turn into", name: "Plain text", icon: "format_paragraph", keys: ["text", "p", "plain"], line: "" },
  { group: "Turn into", name: "Bulleted list", icon: "format_list_bulleted", keys: ["bullet", "ul", "list"], line: "- " },
  { group: "Turn into", name: "Numbered list", icon: "format_list_numbered", keys: ["number", "ol", "numbered"], line: "1. " },
  { group: "Turn into", name: "Checklist", icon: "checklist", keys: ["todo", "task", "check"], line: "- [ ] " },
  { group: "Turn into", name: "Quote", icon: "format_quote", keys: ["quote"], line: "> " },
  { group: "Insert", name: "Picture or media", icon: "image", keys: ["image", "picture", "video", "media"], app: "media" },
  { group: "Insert", name: "Link to a note", icon: "hub", keys: ["note"], put: "[[|]]" },
  { group: "Insert", name: "Web link", icon: "link", keys: ["link", "url"], put: "[|text|](https://)" },
  { group: "Insert", name: "Table", icon: "table", keys: ["table"], own: "| |Column 1| | Column 2 |\n| --- | --- |\n|  |  |\n" },
  { group: "Insert", name: "Code block", icon: "code", keys: ["code"], own: "```\n|\n```\n" },
  { group: "Insert", name: "Divider", icon: "horizontal_rule", keys: ["divider", "hr", "line"], own: "---\n|" },
  { group: "Insert", name: "Today’s date", icon: "calendar_today", keys: ["date", "today"], put: () => day() + "|" },
  { group: "Insert", name: "Time now", icon: "schedule", keys: ["time", "now"], put: () => time() + "|" },
  { group: "Style", name: "Bold", icon: "format_bold", keys: ["bold", "b"], put: "**|**" },
  { group: "Style", name: "Italic", icon: "format_italic", keys: ["italic", "i"], put: "*|*" },
  { group: "Style", name: "Strikethrough", icon: "format_strikethrough", keys: ["strike", "s"], put: "~~|~~" },
  { group: "Linewright", name: "New entry", icon: "note_add", keys: ["new"], app: "new" },
  { group: "Linewright", name: "Home", icon: "home", keys: ["home"], app: "home" },
  { group: "Linewright", name: "Preview", icon: "menu_book", keys: ["preview", "read"], app: "preview" },
  { group: "Linewright", name: "Start or pause the timer", icon: "timer", keys: ["timer"], app: "timer" },
  { group: "Linewright", name: "Settings", icon: "settings", keys: ["settings"], app: "settings" },
];

/** Commands for what's typed after the slash, an exact match first. */
export function matching(q) {
  q = q.toLowerCase(); if (!q) return commands;
  const rank = (c) => (c.keys.includes(q) ? 0 : c.keys.some((k) => k.startsWith(q)) ? 1 : c.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) ? 2 : 3);
  return commands.map((c) => [rank(c), c]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}
const exactly = (q) => commands.find((c) => c.keys.includes(q.toLowerCase()));

/** The lines around a command, rewritten. `before` and `after` are the rest of its line. Returns the new line and the selection inside it. */
export function rewrite(c, before, after, above = "") {
  if (c.line != null) {
    const [, indent, body] = /^(\s*)(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s+)?(.*)$/s.exec(before), head = (/^(#|>|$)/.test(c.line) ? "" : indent) + c.line + (after ? body : body.trimEnd());
    return { text: head + after, from: head.length, to: head.length };
  }
  const raw = typeof c.put === "function" ? c.put() : c.put ?? c.own ?? "|";
  let lead = before, tail = after;
  // Without an empty line above, a divider would turn the text before it into a heading.
  if (c.own) { lead = before.trim() ? before.trimEnd() + "\n\n" : above.trim() ? "\n" : ""; tail = after.trim() ? "\n" + after.trimStart() : ""; }
  const at = [...raw.matchAll(/\|/g)].map((m) => m.index);
  // Tables are full of bars, so theirs are the second and third.
  const [a, b] = c.name === "Table" ? [2, 11] : [at[0], at[1] ?? at[0]];
  const text = c.name === "Table" ? raw.slice(0, 2) + raw.slice(3, 11) + raw.slice(12) : [...raw].join("").replaceAll("|", "");
  return { text: lead + text + tail, from: lead.length + a, to: lead.length + (b > a ? b - 1 : a) };
}

function run(view, c, from, to) {
  const { doc } = view.state, l = doc.lineAt(from), r = rewrite(c, doc.sliceString(l.from, from), doc.sliceString(to, l.to), l.number > 1 ? doc.line(l.number - 1).text : "");
  view.dispatch({ changes: { from: l.from, to: l.to, insert: r.text }, selection: { anchor: l.from + r.from, head: l.from + r.to }, annotations: [byCommand.of(true), isolateHistory.of("full")], userEvent: "input.complete", scrollIntoView: true });
  if (c.app) view.app.command(c.app);
  if (c.put === "[[|]]") startCompletion(view);
}

/** The command being typed at the cursor, if any. Not inside code, where a slash is just a slash. */
function typed(state) {
  const s = state.selection.main; if (!s.empty) return null;
  const l = state.doc.lineAt(s.head), m = /(?:^|\s)\/([a-z0-9]*)$/i.exec(state.doc.sliceString(l.from, s.head)); if (!m) return null;
  for (let n = syntaxTree(state).resolveInner(s.head, -1); n; n = n.parent) if (/Code/.test(n.name)) return null;
  return { from: s.head - m[1].length - 1, to: s.head, q: m[1] };
}
const source = (ctx) => {
  const t = typed(ctx.state); if (!t) return null;
  const list = matching(t.q), groups = [...new Set(commands.map((c) => c.group))];
  return list.length ? { from: t.from, filter: false, options: list.map((c) => ({ label: c.name, detail: "/" + c.keys[0], icon: c.icon, apply: (v, _o, from, to) => run(v, c, from, to), ...(!t.q && { section: { name: c.group, rank: groups.indexOf(c.group) } }) })) } : null;
};
/** What goes between the brackets to reach a note: its title, or its place when the title can't. */
export const linkTo = (n, all) => (/[\]\n|]/.test(n.title) || all.some((x) => x !== n && x.title.toLowerCase() === n.title.toLowerCase()) ? `${n.path}|${n.title.replace(/[\]\s|]+/g, " ").trim()}` : n.title);
/** Notes to link to, once [[ is typed. */
const notes = (ctx) => {
  const l = ctx.state.doc.lineAt(ctx.pos), m = /\[\[([^\[\]\n|]{0,80})$/.exec(ctx.state.doc.sliceString(l.from, ctx.pos)); if (!m || !ctx.view) return null;
  for (let n = syntaxTree(ctx.state).resolveInner(ctx.pos, -1); n; n = n.parent) if (/Code/.test(n.name)) return null;
  const all = ctx.view.app.noteNames(), list = (m[1].trim() ? rank(m[1], all) : all).slice(0, 50);
  return list.length ? { from: ctx.pos - m[1].length, filter: false, options: list.map((n) => ({ label: n.title, detail: n.folder, icon: "description", apply(view, _o, from, to) {
    const insert = linkTo(n, all), shut = view.state.doc.sliceString(to, to + 2) === "]]";
    view.dispatch({ changes: { from, to, insert: insert + (shut ? "" : "]]") }, selection: { anchor: from + insert.length + 2 }, annotations: byCommand.of(true), userEvent: "input.complete", scrollIntoView: true });
  } })) } : null;
};
/** Quick typists finish a command before the menu opens. */
const finish = (view, ok) => { const t = typed(view.state), c = t && exactly(t.q); if (!c || !ok(t.q)) return false; run(view, c, t.from, t.to); return true; };

export const slash = [
  autocompletion({ override: [source, notes], icons: false, interactionDelay: 0, activateOnTypingDelay: 0, tooltipClass: () => "slash", addToOptions: [{ position: 20, render: (o) => icon(o.icon) }] }),
  Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }, { key: "Enter", run: (v) => completionStatus(v.state) !== "active" && finish(v, () => true) }])),
  EditorView.inputHandler.of((v, _a, _b, text) => text === " " && !v.composing && finish(v, (q) => /^h[1-4]$/i.test(q))),
];
