// The writing surface: one CodeMirror editor per tab.
import { EditorState, EditorSelection, StateField, StateEffect, Prec, Compartment } from "@codemirror/state";
import { EditorView, Decoration, WidgetType, keymap, drawSelection, placeholder } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap, undo, redo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { byCommand, slash } from "./commands.js";
import { selectionBar } from "./selectionbar.js";
import { findEmbeds, media, isMediaLink, link, taskMark } from "./text.js";

const style = HighlightStyle.define([
  { tag: t.heading, fontWeight: "700" }, { tag: t.strong, fontWeight: "700" }, { tag: t.emphasis, fontStyle: "italic" }, { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta, t.labelName], color: "var(--faint)" }, { tag: [t.link, t.url], color: "var(--link)" }, { tag: t.quote, color: "var(--mark)" }, { tag: t.monospace, fontFamily: "var(--mono)", fontSize: ".88em" },
]);

// MARK: Pictures and players

class Embed extends WidgetType {
  constructor(address, src, app) { super(); this.address = address; this.src = src; this.app = app; }
  eq(o) { return o.address === this.address && o.src === this.src; }
  get estimatedHeight() { return 300; }
  ignoreEvent() { return true; }
  toDOM(view) { return embedBox(this.address, this.src, this.app, view); }
}

/** A picture or player. The preview uses it too, without a `view`. */
export function embedBox(address, source, app, view, alt = "") {
  const box = document.createElement("div"); box.className = "embed"; box.contentEditable = "false"; box.dataset.state = "loading";
  const m = media(address) || { kind: "image" }, src = source;
  const put = (el, state) => { box.replaceChildren(el); box.dataset.state = state; view?.requestMeasure(); return el; };
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const fail = (s) => put(el("span", { className: "missing", textContent: s }), "failed");
  if (m.kind === "youtube" || m.kind === "vimeo") {
    const name = m.kind === "youtube" ? "Play YouTube video" : "Play Vimeo video";
    const poster = () => { const b = put(el("button", { className: "poster", title: name, ariaLabel: name, type: "button" }), "shown");
    if (m.kind === "youtube") b.style.backgroundImage = `url(https://i.ytimg.com/vi/${m.id}/hqdefault.jpg)`;
    // The site's player loads only when you press play, so opening a note doesn't bring in its scripts or cookies.
    b.onclick = () => {
      const f = el("iframe", { allow: "autoplay; encrypted-media; fullscreen; picture-in-picture", allowFullscreen: true, referrerPolicy: "strict-origin-when-cross-origin", title: "Video" });
      f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups");
      f.src = m.kind === "vimeo" ? `https://player.vimeo.com/video/${m.id}?autoplay=1&dnt=1` : app.player ? `${app.player}${m.id}/${m.start}` : `https://www.youtube-nocookie.com/embed/${m.id}?autoplay=1&playsinline=1&start=${m.start}`;
      put(f, "playing");
    }; };
    poster(); box.stop = () => { if (box.dataset.state === "playing") poster(); };
  } else if (!src) fail(`Can’t find ${address}`);
  else if (m.kind === "image") {
    const i = el("img", { alt, draggable: false, referrerPolicy: "no-referrer" });
    box.textContent = "Loading…";
    i.onload = () => put(i, "shown"); i.onerror = () => fail("Couldn’t load this picture"); i.src = src;
    if (view) i.onmousedown = (e) => { e.preventDefault(); view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.posAtDOM(box)).to } }); view.focus(); };
  } else {
    const p = el(m.kind, { controls: true, preload: "metadata", playsInline: true });
    p.onloadedmetadata = () => { box.dataset.state = "shown"; view?.requestMeasure(); };
    p.onerror = () => fail(`Couldn’t play ${decodeURIComponent(address.split("/").pop())}`);
    p.src = src; put(p, "loading"); box.stop = () => p.pause();
  }
  return box;
}
/** Ticks or unticks the task on a line (from 0). False if there isn't one. */
export function tick(view, n, on) {
  const { doc } = view.state; if (n >= doc.lines) return false;
  const l = doc.line(n + 1), at = taskMark(l.text); if (at < 0) return false;
  view.dispatch({ changes: { from: l.from + at, to: l.from + at + 1, insert: on ? "x" : " " }, annotations: byCommand.of(true), userEvent: "input.tick" }); return true;
}
/** Hidden players would keep making noise. */
export const stopPlayers = (view) => view.dom.querySelectorAll(".embed").forEach((b) => b.stop?.());
/** The line (from 0) at the top of the window, and back again. */
export const topLine = (view) => (view.scrollDOM.scrollTop < 5 ? 0 : view.state.doc.lineAt(view.lineBlockAtHeight(view.scrollDOM.getBoundingClientRect().top - view.documentTop).from).number - 1);
export const showLine = (view, line) => view.dispatch({ effects: EditorView.scrollIntoView(line ? view.state.doc.line(Math.min(line + 1, view.state.doc.lines)).from : 0, { y: "start", yMargin: line ? 12 : 24 }) });

const focused = StateEffect.define(), redraw = StateEffect.define();
const hasFocus = StateField.define({ create: () => false, update: (v, tr) => tr.effects.reduce((a, e) => (e.is(focused) ? e.value : a), v) });

/** The link's text hides under its picture unless the cursor is on that line. */
const embeds = (app, path) => {
  const build = (state, found) => {
    const out = [], active = new Set();
    if (state.field(hasFocus, false)) for (const r of state.selection.ranges) for (let n = state.doc.lineAt(r.from).number, z = state.doc.lineAt(r.to).number; n <= z; n++) active.add(n);
    for (const e of found) {
      const line = state.doc.lineAt(e.from);
      if (!active.has(line.number)) {
        out.push(Decoration.replace({}).range(e.from, e.to));
        if (e.to - e.from === line.text.trim().length) out.push(Decoration.line({ class: "hidden-link" }).range(line.from));
      }
      out.push(Decoration.widget({ widget: new Embed(e.address, app.source(e.address, path()), app), block: true, side: 1 }).range(line.to));
    }
    return { found, deco: Decoration.set(out, true) };
  };
  const scan = (state) => (state.doc.length < 2e6 ? findEmbeds(state.doc.toString()) : []);
  return StateField.define({
    create: (s) => build(s, scan(s)),
    update(v, tr) {
      if (tr.docChanged) return build(tr.state, scan(tr.state));
      return v.found.length && (tr.selection || tr.effects.some((e) => e.is(focused) || e.is(redraw))) ? build(tr.state, v.found) : v;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
};

/** Puts links on lines of their own. */
export function insertEmbeds(view, links, at) {
  const { state } = view; let { from, to } = at == null ? state.selection.main : { from: at, to: at };
  if (view.app.forwardOnly()) from = to;
  const before = state.doc.sliceString(state.doc.lineAt(from).from, from).trim() ? "\n" : "", insert = before + links.map(link).join("\n") + "\n";
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: "input.paste", scrollIntoView: true });
}

// MARK: Forward only

/** Deleting is off, and typing over a selection adds after it instead. */
const forward = (on) => [
  EditorState.transactionFilter.of((tr) => {
    if (!on() || !tr.docChanged || tr.annotation(external) || tr.annotation(byCommand)) return tr;
    if (tr.isUserEvent("delete") || tr.isUserEvent("move")) return [];
    if (!tr.isUserEvent("input") || tr.isUserEvent("input.replace")) return tr;
    let shrinks = false, removed = false;
    tr.changes.iterChanges((a, b, _c, _d, text) => { if (b > a) { removed = true; if (tr.startState.doc.sliceString(a, b).startsWith(text.toString())) shrinks = true; } });
    if (shrinks) return [];
    const sel = tr.startState.selection.main;
    if (!removed || sel.empty) return tr; // Keyboards may still correct the word being typed.
    let text = "";
    tr.changes.iterChanges((_a, _b, _c, _d, s) => { text += s.toString(); });
    return { changes: { from: sel.to, insert: text }, selection: { anchor: sel.to + text.length }, scrollIntoView: true, userEvent: "input.type" };
  }),
  Prec.highest(keymap.of(["Mod-z", "Mod-y", "Mod-Shift-z", "Mod-u", "Alt-u"].map((key) => ({ key, run: on })))),
  Prec.highest(EditorView.domEventHandlers({ beforeinput: (e) => { if (on() && /^(history|delete)/.test(e.inputType)) { e.preventDefault(); return true; } return false; } })),
];
import { Annotation } from "@codemirror/state";
const external = Annotation.define();

// MARK: The editor

export function makeEditor(app, path, text, caret = 0) {
  const looks = new Compartment();
  const state = EditorState.create({
    doc: text, selection: EditorSelection.cursor(Math.min(caret, text.length)),
    extensions: [
      forward(app.forwardOnly), history(), drawSelection(), EditorView.lineWrapping, markdown({ base: markdownLanguage, addKeymap: true }), syntaxHighlighting(style), search({ top: true }),
      hasFocus, EditorView.focusChangeEffect.of((_s, f) => focused.of(f)), embeds(app, path),
      slash, selectionBar, looks.of(placeholder(() => { const p = document.createElement("span"), s = document.createElement("small"); s.textContent = "Type / for commands"; p.append(app.prompt, s); return p; })),
      EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "on", autocapitalize: "sentences", "aria-label": "Entry" }),
      keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
      EditorView.updateListener.of((u) => { if (u.docChanged) app.changed(view, u.transactions.some((x) => x.annotation(external))); else if (u.selectionSet) app.moved(view); }),
      EditorView.domEventHandlers({
        paste(e, v) {
          const files = [...(e.clipboardData?.files || [])], text = e.clipboardData?.getData("text/plain").trim() || "";
          if (isMediaLink(text)) insertEmbeds(v, [text]);
          else if (files.length && !text) app.insertFiles(files);
          else return false;
          e.preventDefault(); return true;
        },
        dragover(e) { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); return false; },
        drop(e, v) {
          const files = [...(e.dataTransfer?.files || [])], text = (e.dataTransfer?.getData("text/uri-list") || "").trim();
          const at = v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.doc.length;
          if (files.length) app.insertFiles(files, at); else if (isMediaLink(text)) insertEmbeds(v, [text], at); else return false;
          e.preventDefault(); return true;
        },
        mousedown(e, v) {
          if (e.button || !(e.metaKey || e.ctrlKey)) return false;
          const p = v.posAtCoords({ x: e.clientX, y: e.clientY }); if (p == null) return false;
          const l = v.state.doc.lineAt(p);
          for (const m of l.text.matchAll(/\[\[([^\]\n|]+)(?:\|[^\]\n]+)?\]\]/g)) if (p >= l.from + m.index && p <= l.from + m.index + m[0].length) { app.openNoteLink(m[1].trim()); e.preventDefault(); return true; }
          for (const m of l.text.matchAll(/https?:\/\/[^\s<>)\]]+/g)) if (p >= l.from + m.index && p <= l.from + m.index + m[0].length) { app.open(m[0]); e.preventDefault(); return true; }
          return false;
        },
      }),
    ],
  });
  const view = new EditorView({ state });
  view.app = app;
  return view;
}
/** Replaces the text with what another device or program wrote, keeping the cursor near its place. */
export function replaceText(view, text) {
  const old = view.state.doc.toString(); let a = 0, b = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  while (b < old.length - a && b < text.length - a && old.at(-1 - b) === text.at(-1 - b)) b++;
  view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, annotations: external.of(true) });
}
export const refreshEmbeds = (view) => view.dispatch({ effects: redraw.of(null) });
export { undo, redo };
export { openSearchPanel, closeSearchPanel, searchPanelOpen } from "@codemirror/search";
export const inputHandler = EditorView.inputHandler;
