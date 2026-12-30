// Plain text rules, with no screen involved.
const IMAGE = "png jpg jpeg gif webp heic avif svg bmp tiff tif", VIDEO = "mp4 mov m4v webm", AUDIO = "mp3 m4a wav aac aiff flac ogg";
const types = Object.fromEntries([[IMAGE, "image"], [VIDEO, "video"], [AUDIO, "audio"]].flatMap(([l, k]) => l.split(" ").map((e) => [e, k])));

/** Reads "90", "90s" and "1h2m3s". */
export function seconds(s) {
  if (/^\d{1,6}$/.test(s)) return +s;
  const m = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s)?$/i.exec(s);
  return m ? (m[1] || 0) * 3600 + (m[2] || 0) * 60 + +(m[3] || 0) : 0;
}

/** What an address points at, or null if it isn't clearly media. */
export function media(address) {
  let u = null;
  try { u = new URL(address); } catch {}
  const web = u && /^https?:$/.test(u.protocol), parts = (web ? u.pathname : address).split("/").filter(Boolean);
  const site = web ? u.hostname.toLowerCase().replace(/^(www|m|music|player)\./, "") : "";
  if (["youtube.com", "youtube-nocookie.com", "youtu.be"].includes(site)) {
    const id = site === "youtu.be" ? parts[0] : parts[0] === "watch" ? u.searchParams.get("v") : ["shorts", "embed", "live", "v"].includes(parts[0]) ? parts[1] : null;
    return id && /^[\w-]{11}$/.test(id) ? { kind: "youtube", id, start: seconds(u.searchParams.get("t") || u.searchParams.get("start") || "") } : null;
  }
  if (site === "vimeo.com") { const id = parts.findLast((p) => /^\d+$/.test(p)); return id ? { kind: "vimeo", id } : null; }
  const kind = types[(/\.([a-z0-9]+)$/i.exec((parts.at(-1) || "").replace(web ? /$/ : /[?#].*$/, "")) || [])[1]?.toLowerCase()];
  return kind ? { kind } : null;
}
export const isMediaLink = (s) => /^https?:\/\/\S+$/i.test(s) && !!media(s);
export const link = (a) => "![](" + a.replaceAll("(", "%28").replaceAll(")", "%29") + ")";

/** Every picture or player link outside code blocks, as { from, to, address }. */
export function findEmbeds(text) {
  const out = [];
  if (!text.includes("![")) return out;
  let at = 0, fenced = false;
  for (const l of text.split("\n")) {
    if (/^ *```/.test(l)) fenced = !fenced;
    else if (!fenced && l.includes("![")) for (const m of l.matchAll(/!\[[^\]\n]*\]\(\s*<?([^\s()<>]+)>?(?:\s+"[^"\n]*")?\s*\)/g)) out.push({ from: at + m.index, to: at + m.index + m[0].length, address: m[1] });
    at += l.length + 1;
  }
  return out;
}

/** Where a task line's mark is, between its brackets, or -1. */
export const taskMark = (line) => { const m = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)+\[(?=[ xX]\]\s)/.exec(line); return m ? m[0].length : -1; };

/** A link inside a note, as a path in the writing folder. Null if it leads outside. */
export function resolve(address, note) {
  let a = address.replace(/[?#].*$/, "");
  try { a = decodeURIComponent(a); } catch {}
  const out = a.startsWith("/") ? [] : note.split("/").slice(0, -1);
  for (const p of a.split("/")) {
    if (p === "..") { if (!out.length) return null; out.pop(); } else if (p && p !== ".") out.push(p);
  }
  return out.length && !out.some((p) => p.startsWith(".") || p.includes("\\")) ? out.join("/") : null;
}

const base = (p) => p.split("/").pop();
export const parent = (p) => p.split("/").slice(0, -1).join("/");
export const stem = (p) => base(p).replace(/(.)\.[^.]*$/, "$1");
export const isDated = (p) => /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d[ \d]*$/.test(stem(p));
/** Named notes go by their name, dated ones by their first line. */
export function titleOf(path, text) {
  if (!isDated(path)) return stem(path);
  let pics = false;
  for (const line of text.split("\n")) {
    const l = line.replace(/!\[.*?\]\(.*?\)/g, () => { pics = true; return ""; }).replace(/^[#*>\- \t\ufeff]+|[#*>\- \t\ufeff]+$/g, "");
    if (l) return [...l].slice(0, 80).join("");
  }
  return pics ? "Picture or video" : "";
}

/** The start of a note without its title or its marks, for a card. */
export function gist(text, title) {
  const out = []; let first = true;
  for (const line of text.slice(0, 4000).split("\n")) {
    const l = line.replace(/!\[.*?\]\(.*?\)/g, "").replace(/^\s*(?:#{1,6}\s+|>\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|```.*|---+\s*$)/, "").replace(/^\s*\|(.*)$/, (_, row) => (/^[\s:|-]+$/.test(row) ? "" : row.replace(/\s*\|\s*/g, " "))).trim(); if (!l) continue;
    if (first && l.replace(/^[#*>\- \t]+|[#*>\- \t]+$/g, "").startsWith(title.replace(/^[#*>\- \t]+|[#*>\- \t]+$/g, ""))) { first = false; continue; }
    first = false; out.push(l.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*+|~~|`/g, "")); if (out.join(" ").length > 200) break;
  }
  return out.join(" ").slice(0, 200).trim();
}

const words = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
export function countWords(text) {
  const t = text.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, " ");
  // Only languages written without spaces need the slower, smarter count.
  if (!words || t.length > 300000 || !/[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff]/.test(t)) return (t.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\-.][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu) || []).length;
  let n = 0;
  for (const s of words.segment(t)) if (s.isWordLike) n++;
  return n;
}
