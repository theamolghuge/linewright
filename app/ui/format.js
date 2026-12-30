// Bold, italic, links and headings for whatever is selected. Each gives a change to make, or null, and undoes itself the second time.
const PREFIX = /^\s*(?:#{1,6}\s+|>\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;
const count = (s, from, step) => { let n = 0; while (n < 3 && s[from + n * step] === "*") n++; return n; };

/** The parts of the selection to mark, line by line, without the spaces, list marks or stars around them. */
function parts(state) {
  const { from, to, empty } = state.selection.main, out = [];
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lines; n++) {
    const l = state.doc.line(n); if (l.from > to) break;
    let a = Math.max(from, l.from) - l.from, b = Math.min(to, l.to) - l.from;
    if (!empty) {
      a = Math.max(a, Math.min(b, PREFIX.exec(l.text)?.[0].length ?? 0));
      while (a < b && /\s/.test(l.text[a])) a++; while (b > a && /\s/.test(l.text[b - 1])) b--;
      if (a === b) continue;
      // Stars at the ends belong outside, if the other end has some too.
      const x = a + count(l.text, a, 1), y = b - count(l.text, b - 1, -1); if (x < y && count(l.text, x - 1, -1) && count(l.text, y, 1)) { a = x; b = y; }
    }
    out.push({ from: l.from + a, to: l.from + b, stars: Math.min(count(l.text, a - 1, -1), count(l.text, b, 1)) });
  }
  return out;
}
const has = (p, n) => (n === 2 ? p.stars >= 2 : p.stars % 2 === 1);

/** Pairs of the same mark inside a part, which would clash with marks around all of it. */
function inner(state, p, n) { const runs = [...state.doc.sliceString(p.from, p.to).matchAll(/\*+/g)].filter((m) => m[0].length === n); return runs.length % 2 ? [] : runs.map((m) => ({ from: p.from + m.index, to: p.from + m.index + n })); }

/** `n` stars: 1 for italic, 2 for bold. */
export function mark(state, n) {
  const all = parts(state); if (!all.length) return null;
  const off = all.every((p) => has(p, n)), stars = "*".repeat(n);
  const changes = all.filter((p) => off || !has(p, n)).flatMap((p) => (off ? [{ from: p.from - n, to: p.from }, { from: p.to, to: p.to + n }] : p.from === p.to ? [{ from: p.from, insert: stars + stars }] : [{ from: p.from, insert: stars }, ...inner(state, p, n), { from: p.to, insert: stars }]));
  const set = state.changes(changes), a = all[0], z = all.at(-1);
  return { changes: set, selection: a.from === z.to ? { anchor: off ? a.from - n : a.from + n } : { anchor: set.mapPos(a.from, 1), head: set.mapPos(z.to, -1) } };
}
function linkAround(state) {
  const { from, to } = state.selection.main, l = state.doc.lineAt(from);
  for (const m of l.text.matchAll(/(^|[^!\[])\[([^\[\]\n]*)\]\(([^()\n]*)\)/g)) { const a = l.from + m.index + m[1].length, b = l.from + m.index + m[0].length; if (from >= a && to <= b) return { from: a, to: b, text: m[2] }; }
  return null;
}
export function link(state) {
  const old = linkAround(state); if (old) return { changes: { from: old.from, to: old.to, insert: old.text }, selection: { anchor: old.from, head: old.from + old.text.length } };
  let { from, to } = state.selection.main; const raw = state.doc.sliceString(from, to); if (raw.includes("\n")) return null;
  from += raw.length - raw.trimStart().length; const s = raw.trim(); to = from + s.length; if (!s) return null;
  const web = /^https?:\/\/\S+$/i.test(s), insert = web ? `[link text](${s})` : `[${s}](https://)`, at = web ? 1 : s.length + 3;
  return { changes: { from, to, insert }, selection: { anchor: from + at, head: from + at + (web ? 9 : 8) } };
}
const lines = (state) => { const { from, to } = state.selection.main, out = []; for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) { const l = state.doc.line(n); if (l.text.trim()) out.push(l); } return out; };
const level = (l) => /^(#{1,6})\s/.exec(l?.text)?.[1].length ?? 0;
export function heading(state, n) {
  const all = lines(state); if (!all.length) return null;
  const to = level(all[0]) === n ? "" : "#".repeat(n) + " ";
  const set = state.changes(all.map((l) => ({ from: l.from, to: l.from + (/^#{1,6}\s+/.exec(l.text)?.[0].length ?? 0), insert: to }))), { anchor, head } = state.selection.main;
  return { changes: set, selection: { anchor: set.mapPos(anchor, 1), head: set.mapPos(head, 1) } };
}
/** What the selection already is. */
export function active(state) { const p = parts(state), n = level(lines(state)[0]); return { bold: p.length > 0 && p.every((x) => has(x, 2)), italic: p.length > 0 && p.every((x) => has(x, 1)), link: !!linkAround(state), h1: n === 1, h2: n === 2 }; }
