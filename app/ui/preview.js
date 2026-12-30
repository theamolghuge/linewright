// The reading view: a note's Markdown laid out as a page.
import MarkdownIt from "markdown-it";
import { resolve } from "./text.js";

// HTML in a note is shown as text, never run. Notes can arrive by sync, so they aren't trusted.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
const esc = md.utils.escapeHtml;

md.inline.ruler.before("link", "note_link", (s, silent) => {
  const m = /^\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(s.src.slice(s.pos, s.posMax));
  if (!m) return false;
  if (!silent) s.push("note_link", "a", 0).meta = { note: m[1].trim(), text: (m[2] || m[1]).trim() };
  s.pos += m[0].length; return true;
});
md.renderer.rules.note_link = (t, i) => `<a href="#" class="note" data-note="${esc(t[i].meta.note)}">${esc(t[i].meta.text)}</a>`;
md.renderer.rules.image = (t, i, o, env, self) => `<span data-embed="${esc(t[i].attrGet("src"))}" data-alt="${esc(self.renderInlineAsText(t[i].children || [], o, env))}"></span>`;
md.core.ruler.push("lines_and_tasks", (s) => {
  s.tokens.forEach((t, i) => {
    if (t.map && t.type !== "inline") t.attrSet("data-line", String(t.map[0]));
    const first = t.type === "inline" && s.tokens[i - 2]?.type === "list_item_open" ? t.children[0] : null, m = first?.type === "text" && /^\[([ xX])\]\s+/.exec(first.content);
    if (!m) return;
    first.content = first.content.slice(m[0].length); s.tokens[i - 2].attrJoin("class", "task");
    const box = new s.Token("task", "input", 0); box.meta = { on: m[1] !== " ", line: t.map[0] }; t.children.unshift(box);
  });
});
md.renderer.rules.task = (t, i) => `<input type="checkbox" data-task="${t[i].meta.line}"${t[i].meta.on ? " checked" : ""}> `;

export const render = (text) => md.render(text);
export const slug = (s) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");

export function makePage(app, path) {
  const page = document.createElement("div");
  page.className = "preview away"; page.tabIndex = 0; page.role = "document"; page.ariaLabel = "Preview";
  // Following a link must never replace the app's own page.
  const go = (e) => {
    const a = e.target.closest?.("a"); if (!a) return;
    e.preventDefault(); if (e.type !== "click") return;
    let to = a.getAttribute("href") || "";
    if (a.dataset.note) app.openNoteLink(a.dataset.note);
    else if (/^(https?|mailto|tel):/i.test(to)) app.open(to);
    else if (to.startsWith("#")) { try { to = decodeURIComponent(to); } catch {} [...page.querySelectorAll("h1,h2,h3,h4,h5,h6")].find((h) => slug(h.textContent) === to.slice(1).toLowerCase())?.scrollIntoView(); }
    else if (!/^[a-z][a-z\d+.-]*:/i.test(to)) app.openPath(resolve(to, path()), a.textContent);
  };
  page.addEventListener("change", (e) => { const b = e.target, n = b.dataset?.task; if (n != null && !app.tick(+n, b.checked)) b.checked = !b.checked; });
  page.addEventListener("click", go); page.addEventListener("auxclick", go);
  return page;
}

/** `embed` makes the same picture or player the editor shows. */
export function fill(page, text, embed) {
  const top = page.scrollTop, body = document.createElement("article");
  body.innerHTML = render(text);
  for (const s of body.querySelectorAll("[data-embed]")) s.replaceWith(embed(s.dataset.embed, s.dataset.alt));
  if (!text.trim()) body.innerHTML = '<p class="empty">Nothing to preview yet.</p>';
  page.replaceChildren(body); page.scrollTop = top;
}

/** The note's line (from 0) at the top of the page, and back again. */
const marks = (page) => [...page.querySelectorAll("[data-line]")];
export function topLine(page) {
  const y = page.getBoundingClientRect().top + 1; if (page.scrollTop < 5) return 0;
  return +(marks(page).find((e) => e.getBoundingClientRect().bottom > y && !e.querySelector("[data-line]"))?.dataset.line ?? 0);
}
export function showLine(page, line) {
  const e = line ? marks(page).filter((x) => +x.dataset.line <= line).at(-1) : null;
  page.scrollTop = e ? e.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop - 12 : 0;
}
