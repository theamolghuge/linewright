import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import * as ed from "./editor.js";
import * as pv from "./preview.js";
import { makeFinder, where } from "./search.js";
import { icon } from "./icons.js";
import { brief, makeHome, when } from "./home.js";
import { makeSettings } from "./settings.js";
import { countWords, isDated, media, parent, resolve, stem, titleOf } from "./text.js";

const $ = (id) => document.getElementById(id);
const prompts = ["What’s on your mind?", "Start anywhere.", "What happened today?", "Say the thing you keep putting off.", "What do you want to remember?", "Write one true sentence."];
const info = await invoke("info"), mac = info.os === "macos", apple = mac || info.os === "ios", trash = info.os === "windows" ? "Recycle Bin" : "Trash";
const narrow = matchMedia("(max-width: 820px)"), nightly = matchMedia("(prefers-color-scheme: dark)");
const prefs = { font: "", size: 19, look: "auto", forward: false, minutes: 15, words: true, chime: true, autosync: false, start: "home", pins: [], preview: false, sidebar: true, open: [], tabs: [], selected: 0 };
try { Object.assign(prefs, JSON.parse(await invoke("settings"))); } catch {}

const fonts = Object.fromEntries((apple ? [["Charter", "Charter, Georgia, serif"], ["Iowan Old Style", "'Iowan Old Style', Georgia, serif"], ["Georgia", "Georgia, serif"], ["Avenir Next", "'Avenir Next', sans-serif"], ["Helvetica Neue", "'Helvetica Neue', sans-serif"], ["Menlo", "Menlo, monospace"]]
  : info.os === "windows" ? [["Georgia", "Georgia, serif"], ["Cambria", "Cambria, serif"], ["Palatino", "'Palatino Linotype', serif"], ["Segoe UI", "'Segoe UI', sans-serif"], ["Calibri", "Calibri, sans-serif"], ["Consolas", "Consolas, monospace"]]
  : [["Serif", "serif"], ["Sans", "sans-serif"], ["Mono", "monospace"]]));
if (!fonts[prefs.font]) prefs.font = Object.keys(fonts)[0];

// MARK: Tabs. Each is { path, text, seen, crlf, view, dirty, error, caret, preview, sheet, page }.

let tabs = [], cur = null, items = [], closed = [], folder = "", savePrefsTimer;
const keep = () => { clearTimeout(savePrefsTimer); savePrefsTimer = setTimeout(putPrefs, 400); };
const putPrefs = () => {
  clearTimeout(savePrefsTimer);
  prefs.tabs = tabs.map((t) => ({ path: t.path, caret: t.view ? t.view.state.selection.main.head : t.caret })); prefs.selected = tabs.indexOf(cur);
  return invoke("save_settings", { text: JSON.stringify(prefs) }).catch(() => {});
};
const textOf = (t) => (t.view ? t.view.state.doc.toString() : t.text ?? "");
const nameOf = (t) => (t.view || t.text != null || !isDated(t.path) ? titleOf(t.path, t.view ? t.view.state.doc.sliceString(0, 4000) : t.text ?? "") : t.title) || "New entry";

const app = {
  player: info.player, prompt: prompts[Math.floor(Math.random() * prompts.length)],
  forwardOnly: () => prefs.forward,
  open: (u) => openUrl(u).catch(oops("Couldn’t open that link")),
  openNoteLink,
  openPath(path, label) { const p = notePaths().find((x) => x === path || x === path + ".md"); return p ? open(p) : ask("Note not found", `“${label}” doesn’t lead to a note in your writing folder.`); },
  source(address, note) {
    if (/^https?:\/\//i.test(address)) return address;
    if (/^[a-z][a-z\d+.-]*:/i.test(address)) return null;
    const p = resolve(address, note), sep = info.os === "windows" ? "\\" : "/";
    return p && convertFileSrc(info.root + sep + p.replaceAll("/", sep));
  },
  changed(view, external) {
    const t = tabs.find((x) => x.view === view); if (!t) return;
    if (!external) { t.dirty = true; t.since ??= Date.now(); clearTimeout(t.timer); t.timer = setTimeout(() => save(t), Date.now() - t.since > 1500 ? 0 : 300); if (clock.end) quiet(true); }
    if (nameOf(t) !== t.title) drawTabs();
    if (t.preview && t.page && !t.ticking) fillPage(t); // The box is already ticked, and redrawing would stop a video.
    status();
  },
  moved: keep,
  command: (name) => act(name),
  tick(line, on) { const t = cur; t.ticking = true; try { return ed.tick(t.view, line, on); } finally { t.ticking = false; } },
  insertFiles,
  noteNames() { const names = titles(); return notePaths().filter((p) => p !== cur?.path).map((path) => ({ path, title: names.get(path), folder: parent(path) })); },
};

async function select(t, focus = true) {
  const came = t !== cur; if (came) leaving();
  cur = t;
  if (!t.view) {
    // Two quick clicks must not load it twice.
    t.loading ??= t.text != null ? Promise.resolve() : invoke("read", { path: t.path }).then((n) => Object.assign(t, n));
    try { await t.loading; } catch (e) { t.loading = null; drop(t); return ask("Couldn’t open that note", String(e)); }
    if (!tabs.includes(t)) return;
    if (!t.view) { t.view = ed.makeEditor(app, () => t.path, t.text, t.caret); t.sheet = document.createElement("div"); t.sheet.className = "sheet"; t.sheet.hidden = true; t.sheet.append(t.view.dom); $("page").append(t.sheet); // The editor rewrites its own classes, so what hides it has to be around it.
      t.text = null; if (t.caret) { const v = t.view; requestAnimationFrame(() => v.dispatch({ scrollIntoView: true })); } }
    if (cur !== t) return;
  }
  // Every note opens the way you last chose, but there's nothing to read on an empty page.
  const on = prefs.preview && !!textOf(t), turned = came && !!t.preview !== on; if (turned) turn(t, on);
  arrange(); if (turned && t.line != null) showAt(t, t.line);
  if (narrow.matches) side(false);
  drawTabs(); drawTree(); status(); keep();
  if (focus) focusOn(t);
  check(t);
}
const focusOn = (t) => (t.preview ? t.page : t.view).focus();
function arrange() {
  $("home").hidden = !!cur; document.body.classList.toggle("athome", !cur); cur ? $("homebutton").removeAttribute("aria-current") : $("homebutton").setAttribute("aria-current", "page");
  if (cur?.preview && !cur.page) { cur.page = pv.makePage(app, ((t) => () => t.path)(cur)); $("page").append(cur.page); fillPage(cur); }
  for (const x of tabs) {
    const away = x !== cur || !!x.preview;
    if (x.sheet && away && !x.sheet.hidden) x.view.contentDOM.blur(); // Hiding it while it has the cursor makes Windows forget the place.
    if (x.sheet) x.sheet.hidden = away; x.page?.classList.toggle("away", x !== cur);
  }
}
const fillPage = (t) => pv.fill(t.page, textOf(t), (address, alt) => ed.embedBox(address, app.source(address, t.path), app, null, alt));
/** No note is chosen here; the tabs stay as they were. */
function goHome() {
  const was = cur; leaving();
  cur = null; if (was?.view && !was.seen && !textOf(was)) drop(was);
  arrange(); if (narrow.matches) side(false);
  drawTabs(); drawTree(); status(); keep(); drawHome(); $("home").focus();
}
let drawing = 0;
async function drawHome() {
  const mine = ++drawing, all = await invoke("texts").catch(() => []); if (cur || mine !== drawing) return;
  const names = titles(); home.draw(all.map((n) => ({ ...n, title: names.get(n.path) || stem(n.path), folder: parent(n.path) })), prefs.pins);
}
function pin(path) { prefs.pins = prefs.pins.includes(path) ? prefs.pins.filter((p) => p !== path) : [...prefs.pins, path]; keep(); if (!cur) drawHome(); }
/** Saves the note being left and remembers the line at the top of it. */
function leaving() { if (!cur) return; save(cur); if (cur.view && (!cur.preview || cur.page)) cur.line = lineOf(cur); }
const lineOf = (t) => (t.preview ? pv.topLine(t.page) : ed.topLine(t.view));
function showAt(t, line) {
  const on = !!t.preview, go = () => { if (cur === t && !!t.preview === on) on ? pv.showLine(t.page, line) : ed.showLine(t.view, line); };
  go(); if (!on) requestAnimationFrame(go); // A page that was hidden has no sizes until it's drawn.
}
function turn(t, on) { t.preview = on; if (on) { ed.closeSearchPanel(t.view); ed.stopPlayers(t.view); } else { t.page?.remove(); t.page = null; } }
/** Shows this note for writing or reading, at the same place, without changing how other notes open. */
function reading(on) {
  const t = cur; if (!t?.view || !!t.preview === on) return;
  const line = lineOf(t); turn(t, on); arrange(); status(); showAt(t, line);
  if (on || !info.mobile) focusOn(t);
}
/** The choice between writing and reading, for every note until it's changed. */
function preview(on = !cur?.preview) { if (!cur?.view) return; prefs.preview = on; reading(on); keep(); }
function open(path, focus) { const t = tabs.find((x) => x.path === path) || add({ path }); return select(t, focus); }
function add(t) { tabs.splice(cur ? tabs.indexOf(cur) + 1 : tabs.length, 0, t); return t; }
async function newEntry(dir = folder) {
  if (typeof dir !== "string") dir = folder;
  // A blank page that's already waiting is as good as a new one.
  const blank = tabs.find((t) => t.view && !t.seen && !textOf(t) && parent(t.path) === dir);
  if (blank) { if (blank === cur) reading(false); return select(blank); }
  try { return await select(add({ path: await invoke("new_entry", { dir, taken: tabs.map((t) => t.path) }), text: "", seen: "", crlf: false })); } catch (e) { oops("Couldn’t start an entry")(e); }
}
async function close(t = cur) {
  if (!t) return;
  await save(t);
  if (t.dirty && t.error && await ask("This entry isn’t saved", `${t.error}\n\nClose it anyway and lose the latest changes?`, ["Keep Open", "Close Anyway"]) !== "Close Anyway") return;
  if (t.dirty && !t.error) return; // Typed into while it was being saved, or waiting for an answer.
  if (t.seen) closed.push(t.path);
  drop(t);
}
function drop(t) {
  const i = tabs.indexOf(t); if (i < 0) return;
  clearTimeout(t.timer); tabs.splice(i, 1); t.view?.destroy(); t.sheet?.remove(); t.page?.remove();
  if (cur === t) { cur = null; const n = tabs[Math.min(i, tabs.length - 1)]; n ? select(n) : goHome(); } else drawTabs();
  keep();
}
const step = (d) => tabs.length && select(tabs[(tabs.indexOf(cur) + d + tabs.length) % tabs.length]);

function drawTabs() {
  $("tabs").replaceChildren(...tabs.map((t) => {
    t.title = nameOf(t);
    const d = document.createElement("div"), s = document.createElement("span"), x = document.createElement("button");
    d.className = "tab" + (t.error ? " unsaved" : ""); d.role = "tab"; d.ariaSelected = String(t === cur); d.tabIndex = t === (cur || tabs[0]) ? 0 : -1; d.title = t.error || t.path; d.draggable = !info.mobile;
    s.textContent = t.title; x.textContent = t.error ? "•" : "×"; x.ariaLabel = `Close ${t.title}`; x.title = "Close";
    d.onclick = (e) => (e.target === x ? close(t) : select(t)); d.onauxclick = (e) => { if (e.button === 1) close(t); };
    d.onkeydown = (e) => { if (e.target !== d) return; if (e.key === "ArrowRight") step(1); else if (e.key === "ArrowLeft") step(-1); else if (e.key === "Enter") focusOn(cur); };
    d.oncontextmenu = (e) => { e.preventDefault(); menu([["Close", () => close(t)], ["Close Others", async () => { for (const o of tabs.filter((o) => o !== t)) await close(o); }], null, ...noteMenu(t.path)], e); };
    d.ondragstart = (e) => { dragged = { tab: t, path: t.path }; e.dataTransfer.setData("text/x-linewright", "tab"); e.dataTransfer.effectAllowed = "move"; };
    d.ondragover = (e) => { if (dragged?.tab && dragged.tab !== t) { e.preventDefault(); const a = tabs.indexOf(dragged.tab), b = tabs.indexOf(t); tabs.splice(a, 1); tabs.splice(b, 0, dragged.tab); [...$("tabs").children].forEach((c, i, all) => { if (i === a) all[b][b > a ? "after" : "before"](c); }); keep(); } };
    d.append(s, x); return d;
  }));
  $("tabs").querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  document.title = cur ? nameOf(cur) : "Linewright";
  if (!info.mobile) getCurrentWindow().setTitle(document.title).catch(() => {});
}
$("tabs").addEventListener("wheel", (e) => { $("tabs").scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; }, { passive: true });

// MARK: Saving

/** One save at a time per note, in order. */
function save(t) { clearTimeout(t.timer); return (t.saving = (t.saving || Promise.resolve()).then(() => saveNow(t))); }
async function saveNow(t) {
  if (!t.dirty || !t.view || !tabs.includes(t)) return;
  const text = textOf(t), first = !t.seen, had = t.error;
  if (!text && first) { t.dirty = false; return; }
  t.dirty = false; t.since = null;
  try {
    t.seen = await invoke("write", { path: t.path, text, crlf: !!t.crlf, seen: t.seen || "", force: false }); t.error = null; touched();
    if (first || (isDated(t.path) && t.listed !== nameOf(t))) { t.listed = nameOf(t); loadTree(); }
  } catch (e) {
    t.dirty = true;
    if (e === "CHANGED") { t.error = "This note was changed somewhere else."; settle(t); } else { t.error = `Couldn’t save: ${e}`; clearTimeout(t.timer); t.timer = setTimeout(() => save(t), 5000); }
  }
  if (had !== t.error) { drawTabs(); status(); } else saved();
}
async function settle(t) {
  if (t.asking) return;
  t.asking = true;
  const a = await ask("This note changed somewhere else", `“${nameOf(t)}” was changed by another program or device while you were writing in it.`, ["Use the Other Version", "Keep Both"]);
  t.asking = false;
  try {
    if (a !== "Use the Other Version") {
      const path = await invoke("new_entry", { dir: parent(t.path), taken: tabs.map((x) => x.path) });
      await invoke("write", { path, text: textOf(t), crlf: !!t.crlf, seen: "", force: false });
      add({ path });
    }
    await reload(t); loadTree();
  } catch (e) { oops("Couldn’t save your version")(e); }
}
async function reload(t) { const n = await invoke("read", { path: t.path }); if (!t.view) { t.text = null; t.loading = null; return; } ed.replaceText(t.view, n.text); Object.assign(t, { seen: n.seen, crlf: n.crlf, dirty: false, error: null, text: null }); drawTabs(); status(); }
/** Picks up changes another program or a sync made to an open note. */
async function check(t) {
  if (!t.view || t.dirty || !t.seen) return;
  await t.saving;
  const now = await invoke("stamp", { path: t.path }).catch(() => t.seen);
  if (t.dirty || now === t.seen || !tabs.includes(t)) return;
  if (now) await reload(t).catch(() => {}); else drop(t);
}
const flush = async () => { await Promise.all(tabs.map(save)); await putPrefs(); };
async function leave(go) {
  await flush();
  const bad = tabs.filter((t) => t.dirty);
  if (bad.length && await ask("Some writing isn’t saved", bad.map((t) => `“${nameOf(t)}”: ${t.error || "still saving"}`).join("\n"), ["Stay", "Quit Anyway"]) !== "Quit Anyway") return;
  go();
}

// MARK: Files

let dragged = null;
async function loadTree() { items = await invoke("tree"); drawTree(); if (!cur) drawHome(); }
const folders = (list = items) => list.flatMap((i) => (i.children ? [i.path, ...folders(i.children)] : []));
/** Wide windows fold it to a strip of icons; narrow ones put it away. */
function side(on) {
  $("side").classList.toggle("shut", !on); $("files").title = $("files").ariaLabel = on ? "Close sidebar" : "Open sidebar"; for (const id of ["files", "drawer"]) $(id).ariaExpanded = String(on);
  if (!narrow.matches) { prefs.sidebar = on; keep(); } if (on) loadTree();
}
const tuck = () => { if (narrow.matches && shown()) side(false); };
const shown = () => !$("side").classList.contains("shut");

const beside = (row, way) => { do row = row[way + "ElementSibling"]; while (row && !row.matches(".row")); return row; };
function drawTree() {
  const out = [];
  const walk = (list, depth) => list.forEach((i) => {
    const d = document.createElement("div"), s = document.createElement("span"), a = document.createElement("small"), b = document.createElement("button"), dir = !!i.children, isOpen = dir && prefs.open.includes(i.path);
    d.className = "row" + (dir ? " folder" : "") + (isOpen ? " open" : ""); d.role = "treeitem"; d.tabIndex = 0; d.ariaLevel = String(depth + 1); d.dataset.path = i.path; if (dir) d.ariaExpanded = String(isOpen);
    d.ariaSelected = String(dir ? i.path === folder : i.path === cur?.path); d.style.setProperty("--depth", depth); d.draggable = !info.mobile;
    const n = dir && notePaths(i.children).length; a.textContent = dir ? n || "" : i.time ? brief(i.time) : ""; s.textContent = i.title; d.title = dir ? `${i.title}\n${n} ${n === 1 ? "note" : "notes"}` : `${i.title}\nChanged ${when(i.time).replace(/^[JY]/, (c) => c.toLowerCase())}`; b.append(icon("more_vert")); b.ariaLabel = `Actions for ${i.title}`;
    const more = () => (dir ? folderMenu(i.path) : noteMenu(i.path));
    const go = () => { if (dir) { prefs.open = isOpen ? prefs.open.filter((p) => p !== i.path) : [...prefs.open, i.path]; folder = isOpen ? parent(i.path) : i.path; keep(); drawTree(); $("tree").querySelector(`[data-path="${CSS.escape(i.path)}"]`)?.focus(); } else { folder = parent(i.path); open(i.path); } };
    d.onclick = (e) => { if (e.target === b) menu(more(), e); else go(); };
    d.onkeydown = (e) => {
      if (e.target !== d) return;
      if (e.key === "Enter" || e.key === " ") go(); else if (e.key === "ArrowDown") beside(d, "next")?.focus(); else if (e.key === "ArrowUp") beside(d, "previous")?.focus();
      else if ((e.key === "ArrowRight" && dir && !isOpen) || (e.key === "ArrowLeft" && isOpen)) go(); else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) toTrash(i.path, i.title, dir); else if (e.key === "F2") rename(i.path); else return;
      e.preventDefault();
    };
    d.oncontextmenu = (e) => { e.preventDefault(); menu(more(), e); };
    d.ondragstart = (e) => { dragged = { path: i.path }; e.dataTransfer.setData("text/x-linewright", i.path); e.dataTransfer.effectAllowed = "move"; };
    target(d, dir ? i.path : parent(i.path));
    d.append(...(dir ? [icon("chevron_right"), icon(isOpen ? "folder_open_fill" : "folder_fill")] : [icon("description")]), s, a, b); out.push(d);
    if (isOpen) walk(i.children, depth + 1);
    if (isOpen && !i.children.length) { const p = document.createElement("p"); p.className = "bare"; p.style.setProperty("--depth", depth + 1); p.textContent = "Empty"; out.push(p); }
  });
  walk(items, 0);
  if (!out.length) { const p = document.createElement("p"); p.textContent = "Your entries will show up here."; out.push(p); }
  const top = $("tree").scrollTop; $("tree").replaceChildren(...out); $("tree").scrollTop = top;
}
function target(el, dir) {
  el.ondragover = (e) => { if (!dragged || dragged.path === dir || parent(dragged.path) === dir) return; e.preventDefault(); e.stopPropagation(); el.classList.add("over"); };
  el.ondragleave = () => el.classList.remove("over");
  el.ondrop = (e) => { el.classList.remove("over"); if (!dragged) return; e.preventDefault(); e.stopPropagation(); move(dragged.path, dir); dragged = null; };
}
target($("tree"), ""); document.addEventListener("dragend", () => { dragged = null; });

const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
const swap = (p, a, b) => (inside(p, a) ? b + p.slice(a.length) : p);
/** Saves first, so nothing is written back to the old place, then points tabs at the new one. */
async function relocate(path, how) {
  const mine = tabs.filter((t) => inside(t.path, path));
  await Promise.all(mine.map(save));
  if (mine.some((t) => t.error)) return ask("This can’t be moved yet", "It has writing that isn’t saved.");
  if (mine.some((t) => t.path === path && !t.seen)) return ask("Write something first", "An empty entry isn’t in your folder yet.");
  try {
    const to = await how(); touched();
    for (const t of tabs) { t.path = swap(t.path, path, to); if (t.view) ed.refreshEmbeds(t.view); if (t.page) fillPage(t); }
    prefs.open = prefs.open.map((p) => swap(p, path, to)); closed = closed.map((p) => swap(p, path, to)); prefs.pins = prefs.pins.map((p) => swap(p, path, to)); folder = swap(folder, path, to);
    drawTabs(); await loadTree(); keep(); return to;
  } catch (e) { ask("That didn’t work", String(e)); }
}
const move = (path, dir) => relocate(path, () => invoke("move_to", { path, dir })).then(() => { if (dir && !prefs.open.includes(dir)) { prefs.open.push(dir); drawTree(); } });
async function rename(path) { const dated = isDated(path), n = await ask("Rename", dated ? "Without a name, an entry goes by its first line." : "", ["Cancel", "Rename"], dated ? "" : stem(path)); if (n?.trim()) relocate(path, () => invoke("rename", { path, name: n })); }
async function newFolder(dir = "") {
  const name = await ask("New folder", dir ? `Inside “${dir}”.` : "", ["Cancel", "Create"], ""); if (!name?.trim()) return;
  try { const p = await invoke("new_folder", { dir, name }); prefs.open = [...new Set([...prefs.open, ...(dir ? [dir] : []), p])]; folder = p; if (!shown()) side(true); await loadTree(); keep(); } catch (e) { ask("Couldn’t make that folder", String(e)); }
}
async function toTrash(path, title, dir) {
  if (await ask(`Move “${title}” to the ${trash}?`, dir ? "Everything inside goes with it." : "", ["Cancel", "Move"]) !== "Move") return;
  const mine = tabs.filter((t) => inside(t.path, path)); await Promise.all(mine.map(save));
  try { if (dir || mine.every((t) => t.seen)) { await invoke("discard", { path }); touched(); } mine.forEach((t) => { t.dirty = false; drop(t); }); if (inside(folder, path)) folder = parent(path); closed = closed.filter((p) => !inside(p, path)); prefs.pins = prefs.pins.filter((p) => !inside(p, path)); keep(); await loadTree(); } catch (e) { ask(`Couldn’t move it to the ${trash}`, String(e)); }
}
const moveMenu = (path) => (e) => menu([["Top level", () => move(path, "")], ...folders().filter((f) => !inside(f, path)).map((f) => [f, () => move(path, f)])], e);
const reveal = (path) => (info.mobile ? [] : [[mac ? "Show in Finder" : info.os === "windows" ? "Show in Explorer" : "Show in Folder", () => invoke("reveal", { path }).catch(oops("Couldn’t show it"))]]);
const titleFor = (path) => tabs.find((t) => t.path === path)?.title || (function f(l) { for (const i of l) { if (i.path === path) return i.title; const r = i.children && f(i.children); if (r) return r; } })(items) || stem(path);
/** Every note's title at once. Asking one by one is slow in a big folder. */
const titles = () => { const m = new Map(); (function f(l) { for (const i of l) i.children ? f(i.children) : m.set(i.path, i.title); })(items); for (const t of tabs) if (t.title) m.set(t.path, t.title); return m; };
const notePaths = (list = items) => list.flatMap((i) => i.children ? notePaths(i.children) : [i.path]);
function findNotePath(query) {
  const q = query.trim().toLocaleLowerCase(); if (!q) return null;
  return notePaths().find((p) => p.toLocaleLowerCase() === q || stem(p).toLocaleLowerCase() === q || titleFor(p).toLocaleLowerCase() === q)
    || notePaths().find((p) => stem(p).toLocaleLowerCase().includes(q) || titleFor(p).toLocaleLowerCase().includes(q));
}
async function openNoteLink(label) {
  await save(cur);
  const path = findNotePath(label);
  if (!path) return ask("Note not found", `There isn’t a note named “${label}”. Create it from the + button, then link to it as [[${label}]].`);
  return open(path);
}
async function readAllNotes() {
  await Promise.all(tabs.map(save));
  return invoke("texts");
}
async function openMatch(path, q) {
  await open(path); if (cur?.path !== path || !q) return;
  const hit = where(q, textOf(cur).toLowerCase()); if (!hit) return;
  cur.view.dispatch({ selection: { anchor: hit.at, head: hit.at + hit.length }, scrollIntoView: true });
  if (cur.preview) showAt(cur, cur.view.state.doc.lineAt(hit.at).number - 1); else cur.view.focus();
}
function openFolder(path) { const up = path.split("/").map((_, i, a) => a.slice(0, i + 1).join("/")); prefs.open = [...new Set([...prefs.open, ...up])]; folder = path; side(true); keep(); drawTree(); $("tree").querySelector(`[data-path="${CSS.escape(path)}"]`)?.focus(); }
async function backlinks(path = cur?.path) {
  if (!path) return;
  const title = titleFor(path), keys = [...new Set([title, stem(path), path])].filter(Boolean);
  const escaped = keys.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`\\[\\[(?:${escaped.join("|")})(?:\\|[^\\]]+)?\\]\\]`, "i");
  const all = await readAllNotes(), hits = all.filter((n) => n.path !== path && pattern.test(n.text));
  if (!hits.length) return ask("No backlinks yet", `No other notes link to “${title}”. Add [[${title}]] to a note to link it here.`);
  menu(hits.map((h) => [titleFor(h.path), () => open(h.path)]), { clientX: innerWidth, clientY: 48 });
}
const noteMenu = (path) => [[prefs.pins.includes(path) ? "Unpin from Home" : "Pin to Home", () => pin(path)], ["Show Backlinks", () => backlinks(path)], ["Rename…", () => rename(path)], ["Move to…", moveMenu(path)], ...reveal(path), null, [`Move to ${trash}…`, () => toTrash(path, titleFor(path), false)]];
const folderMenu = (path) => [["New Entry Here", () => newEntry(path)], ["New Folder…", () => newFolder(path)], null, ["Rename…", () => rename(path)], ["Move to…", moveMenu(path)], ...reveal(path), null, [`Move to ${trash}…`, () => toTrash(path, path.split("/").pop(), true)]];

async function insertFiles(files, at) {
  if (!cur) await newEntry();
  const t = cur, links = [];
  for (const f of files) {
    const name = f.name && media(f.name) ? f.name : f.type.startsWith("image/") ? `Pasted picture.${f.type.slice(6).split("+")[0]}` : null;
    if (!name) { await ask("Only pictures, video and sound can go in a note", f.name); continue; }
    if (f.size > 100e6) { await ask("That file is too big", `“${f.name}” is over 100 MB, which GitHub doesn’t accept.`); continue; }
    try { links.push(await invoke("attach", new Uint8Array(await f.arrayBuffer()), { headers: { name: [...new TextEncoder().encode(name)].map((b) => b.toString(16).padStart(2, "0")).join("") } })); } catch (e) { await ask("Couldn’t add that file", String(e)); }
  }
  if (links.length) touched();
  if (links.length && t.view) { if (t === cur) reading(false); ed.insertEmbeds(t.view, links, at); t.view.focus(); }
}

// MARK: GitHub

let syncing = false, synced = "";
const hub = { state: () => invoke("github_state"), sync: () => invoke("github_sync"), look: (repo) => invoke("github_look_up", { repo }) };
/** What the cloud button shows: idle, busy, done, waiting, offline, problem or copies. */
let cloudIs = "idle";
const clouds = { idle: ["cloud", "Sync"], busy: ["sync", "Syncing…"], done: ["cloud_done", "Synced"], waiting: ["cloud_upload", "Not synced yet"], offline: ["cloud_off", "Offline"], problem: ["cloud_alert", "Sync problem"], copies: ["cloud_alert", "Two versions"] };
function cloud(s = cloudIs) {
  cloudIs = s; const b = $("sync"), [pic, words] = clouds[s], text = document.createElement("span"); text.textContent = words;
  b.replaceChildren(icon(pic), ...(prefs.autosync || s === "busy" || s === "done" ? [text] : [])); b.dataset.is = s; b.classList.toggle("busy", s === "busy");
  b.title = s === "problem" ? auto.why : s === "copies" ? "A note was changed in two places. Click to see which." : s === "offline" ? "Your notes are safe on this device and will sync when you’re back online." : `Sync with GitHub${synced ? `. Last synced ${synced}` : ""}`; b.ariaLabel = `${words}. ${b.title}`;
}
async function busy(f) { if (syncing) return; syncing = true; cloud("busy"); try { return await f(); } finally { syncing = false; cloud("idle"); } }
/** Sends and fetches everything once. Open notes pick up what arrived. */
async function exchange() {
  const n = auto.edits; await flush(); const r = await hub.sync();
  for (const t of [...tabs]) if (t.view) await check(t); else if (t.text == null) t.loading = null;
  await loadTree();
  synced = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); auto.last = Date.now(); auto.why = ""; if (auto.edits === n) auto.since = 0;
  return r;
}
const tellCopies = (list) => ask("Some notes were changed in two places", `Both versions are kept. The ones from GitHub are:\n\n${list.join("\n")}`);
async function sync() {
  if (syncing) return;
  if (auto.copies.length) { const list = auto.copies; auto.copies = []; cloud(auto.since ? "waiting" : "done"); return tellCopies(list); }
  const st = await hub.state();
  if (!st.repo || !st.signed_in) return connect();
  let done = false; quiet(false);
  await busy(async () => {
    try {
      const r = await exchange(); done = true;
      if (r.copies.length) await tellCopies(r.copies);
      if (r.skipped.length) await ask("Some files stayed on GitHub", `This device can’t store these names:\n\n${r.skipped.join("\n")}`);
    } catch (e) { auto.why = String(e); if (await ask("Couldn’t sync with GitHub", String(e), ["GitHub Settings…", "OK"]) === "GitHub Settings…") setTimeout(() => connect(true)); }
  });
  cloud(done ? (auto.since && prefs.autosync ? "waiting" : "done") : prefs.autosync ? "problem" : "idle");
  if (done && !prefs.autosync) setTimeout(() => { if (!syncing && cloudIs === "done") cloud("idle"); }, 3000);
  later(done ? auto.quiet : auto.retry);
}

// Automatic sync: only when switched on, a while after the last change, and never with a question in the middle of writing.
const auto = { quiet: 30e3, longest: 180e3, gap: 60e3, poll: 300e3, retry: 300e3, timer: 0, last: 0, since: 0, edits: 0, why: "", copies: [] };
/** Notes that something here changed. */
function touched() { auto.edits++; auto.since ||= Date.now(); if (!prefs.autosync) return; if (!syncing && !auto.copies.length && cloudIs !== "offline" && cloudIs !== "problem") cloud("waiting"); later(auto.quiet); }
/** The next automatic sync, `wait` from now, but not too soon after the last one or too long after the first change. */
function later(wait) {
  clearTimeout(auto.timer); if (!prefs.autosync) return;
  if (!auto.since) wait = Math.max(wait, auto.last + auto.poll - Date.now()); else if (wait === auto.quiet) wait = Math.min(wait, Math.max(0, auto.since + auto.longest - Date.now()));
  auto.timer = setTimeout(autosync, Math.max(wait, auto.last + auto.gap - Date.now()));
}
async function autosync() {
  clearTimeout(auto.timer); if (!prefs.autosync) return;
  if (syncing || $("ask").open) return later(auto.quiet);
  if (document.hidden && !auto.since) return; // Coming back to the window starts it again.
  if (!navigator.onLine) return cloud("offline");
  let next = "problem";
  await busy(async () => {
    try {
      const st = await hub.state(); if (!st.repo || !st.signed_in) throw "Sign in to GitHub again to keep syncing.";
      const r = await exchange(); auto.copies.push(...r.copies); next = auto.copies.length ? "copies" : auto.since ? "waiting" : "done";
    } catch (e) { auto.why = String(e); auto.last = Date.now(); if (/couldn’t be reached/.test(auto.why)) next = "offline"; }
  });
  cloud(next); later(next === "offline" ? auto.gap : next === "problem" ? auto.retry : auto.quiet);
}
/** Turning it on uploads without a click from then on, so a public repository gets a warning first. */
async function setAuto(on) {
  if (on) {
    try {
      const st = await hub.state(); if (!st.repo || !st.signed_in) { await ask("Connect a repository first", "Then your notes can sync by themselves."); return false; }
      const repo = await hub.look(st.repo);
      if (!repo.private && await ask("This repository is public", `Anyone on the internet can read “${repo.name}”. Everything you write would be published there soon after you write it.`, ["Publish Automatically", "Cancel"]) !== "Publish Automatically") return false;
    } catch (e) { await ask("Couldn’t turn that on", String(e)); return false; }
  }
  prefs.autosync = on; auto.copies = []; auto.last = 0; await putPrefs(); cloud("idle"); if (on) autosync(); else clearTimeout(auto.timer);
  return on;
}
addEventListener("online", () => { if (prefs.autosync) { auto.last = 0; autosync(); } }); addEventListener("offline", () => { if (prefs.autosync && !syncing) cloud("offline"); });

async function connect(again) {
  let st = await invoke("github_state");
  if (!st.signed_in || again) {
    for (;;) {
      const token = await ask("Sign in to GitHub", "Linewright needs an access token to store your notes. On GitHub, make a fine-grained token that can read and write “Contents” for your notes repository, then paste it here. It’s kept on this device only.", ["Get a Token…", ...(st.signed_in ? ["Skip"] : ["Cancel"]), "Sign In"], "", true);
      if (token === "Skip") break;
      if (token == null) return;
      if (token === "Get a Token…") { app.open("https://github.com/settings/personal-access-tokens/new"); continue; }
      try { await invoke("github_sign_in", { token }); break; } catch (e) { await ask("Couldn’t sign in", String(e)); }
    }
  }
  const a = await ask("Choose a GitHub repository", "Paste the address of a repository. Each time you press Sync, your whole writing folder is uploaded there, pictures included, and changes from GitHub come back here.", ["Create a Private One…", "Cancel", "Connect"], st.repo ? `https://github.com/${st.repo}` : st.suggested ? `https://github.com/${st.suggested}` : "");
  if (a == null) return;
  try {
    let repo;
    if (a === "Create a Private One…") {
      const name = await ask("Create a private repository", "Only you will be able to see it.", ["Cancel", "Create and Sync"], "linewright-notes"); if (!name?.trim()) return;
      repo = await busy(() => invoke("github_create", { name }));
    } else {
      repo = await busy(() => invoke("github_look_up", { repo: a }));
      if (!repo.private && await ask("This repository is public", `Anyone on the internet can read “${repo.name}”. Your notes would be public too.`, ["Upload Publicly", "Cancel"]) !== "Upload Publicly") return;
    }
    if (st.repo !== repo.name) prefs.autosync = false; // It was agreed to for the other one.
    await invoke("github_connect", { repo: repo.name }); await sync();
  } catch (e) { ask("Couldn’t connect to GitHub", String(e)); }
}

// MARK: Bar

/** While the timer runs, everything but the page fades as you type. */
const quiet = (on) => { for (const id of ["bar", "tools"]) $(id).classList.toggle("quiet", on); };
const clock = { left: prefs.minutes * 60, end: 0 }, paused = () => !clock.end && Math.ceil(clock.left) < prefs.minutes * 60;
const left = () => (clock.end ? Math.max(0, (clock.end - Date.now()) / 1000) : clock.left);
function tick() {
  const s = Math.ceil(left());
  if (clock.end && !s) { clock.end = 0; clock.left = prefs.minutes * 60; clock.up = Date.now() + 4000; quiet(false); if (prefs.chime) chime(); if (!info.mobile) getCurrentWindow().requestUserAttention(2).catch(() => {}); }
  const text = clock.up > Date.now() ? "Time’s up" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, b = $("timer"), pic = clock.end ? "pause" : "play_arrow";
  b.hidden = !clock.end && !paused() && !(clock.up > Date.now());
  if (b.textContent === text && b.firstChild?.dataset.name === pic) return;
  b.replaceChildren(icon(pic), text); b.classList.toggle("on", !!clock.end); b.title = `${clock.end ? "Pause" : "Start"} the timer. Right-click to change its length.`;
}
function chime() { try { const c = new AudioContext(), o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(0.2, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 1.2); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 1.2); o.onended = () => c.close(); } catch {} }
function toggleTimer() { if (clock.end) { clock.left = left(); clock.end = 0; } else { clock.end = Date.now() + (clock.left || prefs.minutes * 60) * 1000; } clock.up = 0; tick(); }
setInterval(tick, 500);
let counting;
function status() {
  const p = $("preview"), words = cur?.preview ? "Write" : "Preview";
  if (p.textContent !== words) { const s = document.createElement("span"); s.textContent = words; p.replaceChildren(icon(cur?.preview ? "edit" : "menu_book"), s); p.title = p.ariaLabel = cur?.preview ? "Back to writing" : "Preview"; p.classList.toggle("on", !!cur?.preview); }
  $("words").hidden = !prefs.words; saved();
  $("forward").hidden = !prefs.forward; clearTimeout(counting);
  const f = () => { const n = cur ? countWords(textOf(cur)) : 0; $("words").textContent = `${n.toLocaleString()} ${n === 1 ? "word" : "words"}`; };
  if ((cur?.view?.state.doc.length ?? 0) < 20000) f(); else counting = setTimeout(f, 400);
}
/** Says the note is safe on this device. With automatic sync on, the cloud button says more than that. */
function saved() {
  const s = $("saved"), bad = !!cur?.error;
  s.textContent = bad ? "Not saved" : "Saved"; s.title = bad ? cur.error : "Saved on this device"; s.classList.toggle("bad", bad); s.classList.toggle("busy", !!cur?.dirty); s.hidden = !bad && (prefs.autosync || !(cur?.seen || cur?.dirty));
}
function look() {
  const r = document.documentElement;
  r.classList.add("ready"); r.classList.toggle("dark", prefs.look === "dark" || (prefs.look === "auto" && nightly.matches)); r.style.setProperty("--size", prefs.size + "px"); r.style.setProperty("--face", fonts[prefs.font]);
  document.querySelectorAll("meta[name=theme-color]").forEach((m) => { m.removeAttribute("media"); m.content = r.classList.contains("dark") ? "#1d1f24" : "#eceef4"; });
  if (!info.mobile) getCurrentWindow().setTheme(prefs.look === "auto" ? null : prefs.look).catch(() => {});
  if (mac) getCurrentWindow().setBackgroundColor(r.classList.contains("dark") ? "#1d1f24" : "#eceef4").catch(() => {});
  tabs.forEach((t) => t.view?.requestMeasure()); status(); keep();
}
const size = (n) => { prefs.size = Math.min(48, Math.max(12, n)); look(); };
const setMinutes = (m) => { prefs.minutes = m; clock.left = m * 60; clock.end = 0; tick(); keep(); };
const timerMenu = (e) => menu([...[5, 10, 15, 20, 30, 45, 60].map((m) => [`${m} minutes`, () => setMinutes(m), m === prefs.minutes]), null, ["Reset", () => setMinutes(prefs.minutes)]], e);
const forward = () => { prefs.forward = !prefs.forward; status(); keep(); if (cur) focusOn(cur); };
async function copyForAI() {
  const text = cur && textOf(cur); if (!text) return;
  try { await navigator.clipboard.writeText("Below is something I wrote freely, without editing. Respond like a thoughtful friend: tell me what seems to matter most here, point out one thing I may not be seeing, and ask me one good question. Don’t summarise it back to me.\n\n---\n\n" + text); $("ai").textContent = "Copied"; setTimeout(() => { $("ai").textContent = "Copy for AI"; }, 1500); } catch (e) { oops("Couldn’t copy")(e); }
}
const full = async () => { const w = getCurrentWindow(); w.setFullscreen(!(await w.isFullscreen())); };
const find = () => { if (!cur) return searchAll(); reading(false); ed.openSearchPanel(cur.view); };
const pick = () => $("picker").click();
$("picker").onchange = () => { insertFiles([...$("picker").files]); $("picker").value = ""; };
const more = (e) => menu([...(cur ? [["Insert Picture or Media…", pick, false, "image"], ["Find and Replace…", find, false, "find_in_page"], ["Show Backlinks", () => backlinks(), false, "hub"], ["Copy for AI", copyForAI, false, "content_copy"]] : [["New Entry", () => newEntry(), false, "note_add"]]), ...(info.mobile ? [] : [["Full Screen", full, false, "fullscreen"]]), null, ...(cur ? [[clock.end ? "Pause Timer" : paused() ? "Resume Timer" : `Start ${prefs.minutes}-Minute Timer`, toggleTimer, false, "timer"], ...(clock.end || paused() ? [["Reset Timer", () => setMinutes(prefs.minutes), false, "schedule"]] : [])] : []), ["Forward Only", forward, prefs.forward, "arrow_forward"], ...(narrow.matches ? [["Sync with GitHub", sync, false, "cloud"], ["Settings", () => settings.open(), false, "settings"]] : [])], e);

const finder = makeFinder($("finder"), {
  notes: async () => { const all = await readAllNotes(), names = titles(); return all.map((n) => ({ ...n, title: names.get(n.path) || stem(n.path), folder: parent(n.path), lower: n.text.toLowerCase() })); },
  folders: () => folders().map((path) => ({ path, title: path })), openNote: openMatch, openFolder,
  actions: () => [["New entry", "note_add", "new"], ["New folder", "create_new_folder", "folder"], ...(!cur ? [] : [["Home", "home", "home"], [cur.preview ? "Back to writing" : "Preview", "menu_book", "preview"], ["Find and replace in this note", "find_in_page", "find"], ["Insert picture or media", "image", "media"], [clock.end ? "Pause the timer" : "Start the timer", "timer", "timer"]]), ["Sync with GitHub", "cloud", "sync"], ["Settings", "settings", "settings"]].map(([title, icon, name]) => ({ title, icon, run: () => act(name) })),
});
const searchAll = () => finder.open();
const home = makeHome($("home"), { open: (p) => open(p), pin, menu: (p, e) => menu(noteMenu(p), e), create: () => newEntry(), search: searchAll });
const settings = makeSettings($("settings"), { prefs, fonts, info, invoke, open: app.open, look, status, keep, size: (n) => size(n), minutes: setMinutes, command: (n) => act(n), setAuto, state: () => hub.state() });
document.querySelectorAll("[data-icon]").forEach((b) => b.prepend(icon(b.dataset.icon)));
const clicks = { homebutton: goHome, plus: () => newEntry(), fresh: () => newEntry(), searchall: () => { tuck(); searchAll(); }, preview: () => preview(), timer: toggleTimer, forward, sync, files: () => side(!shown()), drawer: () => side(true), notes: () => side(true), settingsbutton: () => { tuck(); settings.open(); }, more, addfolder: () => newFolder(folder) };
for (const [id, f] of Object.entries(clicks)) $(id).onclick = f;
$("timer").oncontextmenu = (e) => { e.preventDefault(); timerMenu(e); };
$("sync").oncontextmenu = (e) => { e.preventDefault(); menu([["Choose Repository…", () => connect(true)]], e); };
$("shade").onclick = () => side(false);
addEventListener("pointermove", () => quiet(false)); addEventListener("pointerdown", () => quiet(false));

// MARK: Menus and questions

let menuFrom = null;
function menu(list, e) {
  const m = $("menu"), at = e?.currentTarget instanceof Element && e.type === "click" && e.target.closest("button") ? e.target.closest("button").getBoundingClientRect() : null, x = at ? at.left : e?.clientX ?? 40, y = e?.clientY ?? 40;
  if (m.hidden) menuFrom = document.activeElement;
  m.replaceChildren(...list.map((i) => {
    if (!i) return document.createElement("hr");
    const b = document.createElement("button"); b.role = "menuitem"; b.textContent = i[0]; b.title = i[0]; if (i[3]) b.prepend(icon(i[3])); if (i[2]) b.className = "on";
    b.onclick = (ev) => { ev.stopPropagation(); shutMenu(); i[1]({ clientX: x, clientY: y }); }; return b;
  }));
  m.hidden = false; m.style.left = "0"; m.style.top = "0";
  const r = m.getBoundingClientRect(), up = at && at.top > innerHeight / 2;
  m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px"; m.style.top = Math.max(8, Math.min(up ? at.top - r.height - 4 : at ? at.bottom + 4 : y, innerHeight - r.height - 8)) + "px";
  if (!info.mobile) m.querySelector("button")?.focus();
}
function shutMenu() { if ($("menu").hidden) return; $("menu").hidden = true; menuFrom?.isConnected && menuFrom.focus(); }
addEventListener("pointerdown", (e) => { if (!$("menu").contains(e.target)) shutMenu(); }, true);
$("menu").onkeydown = (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = [...$("menu").querySelectorAll("button")]; if (e.key === "Escape") shutMenu(); else if (d) all[(all.indexOf(document.activeElement) + d + all.length) % all.length].focus(); else return; e.preventDefault(); e.stopPropagation(); };

let queue = Promise.resolve();
/** Asks one thing at a time. The last button is the main one. With `value`, the main button returns the text. Escape returns null. */
function ask(title, text = "", buttons = ["OK"], value = null, secret = false) {
  const show = () => new Promise((done) => {
    const d = $("ask"), input = d.querySelector("input"), was = document.activeElement;
    d.querySelector("h1").textContent = title; d.querySelector("p").textContent = text; d.querySelector("p").hidden = !text;
    input.hidden = value == null; input.value = value ?? ""; input.type = secret ? "password" : "text"; input.ariaLabel = title;
    d.querySelector(".buttons").replaceChildren(...buttons.map((b, i) => { const e = document.createElement("button"), main = i === buttons.length - 1; e.type = main ? "submit" : "button"; e.value = b; e.textContent = b; if (main) e.className = "main"; else e.onclick = () => d.close(b); return e; }));
    d.returnValue = "";
    d.onclose = () => { const r = d.returnValue; input.value = ""; was?.isConnected && was.focus(); done(!r || r === "Cancel" ? null : value != null && r === buttons.at(-1) ? typed : r); };
    let typed = ""; d.querySelector("form").onsubmit = () => { typed = input.value; };
    d.showModal(); if (value != null) { input.focus(); input.select(); } else d.querySelector(".main").focus();
  });
  const r = queue.then(show); queue = r.catch(() => {}); return r;
}
const oops = (title) => (e) => ask(title, String(e));

// MARK: Shortcuts. The Mac menu bar handles its own; other systems have no menu, so keys come here.

const edit = (f, name) => () => { if (cur?.view?.hasFocus) { if (!prefs.forward) f(cur.view); } else document.execCommand(name); };
const actions = {
  home: goHome, settings: () => settings.open(), timer: () => toggleTimer(), new: () => newEntry(), folder: () => newFolder(folder), close: () => close(), reopen: () => { const p = closed.pop(); if (p) open(p); }, sync, connect: () => connect(true), undo: edit(ed.undo, "undo"), redo: edit(ed.redo, "redo"), searchall: searchAll, preview: () => preview(),
  find, media: pick, files: () => side(!shown()), larger: () => size(prefs.size + 1), smaller: () => size(prefs.size - 1), size: () => size(19), quit: () => leave(() => invoke("quit")),
};
/** Runs a menu command or shortcut. A question has to be answered first; Settings just closes. */
function act(name) {
  if ($("ask").open && name !== "quit") return;
  const adjusts = ["larger", "smaller", "size"].includes(name);
  if ($("settings").open && !adjusts && name !== "quit" && name !== "settings") $("settings").close();
  if ($("finder").open && !adjusts && name !== "searchall") $("finder").close();
  actions[name]?.(); if (adjusts) settings.refresh();
}
const keys = { ",": "settings", n: "new", "shift+n": "folder", w: "close", "shift+t": "reopen", "shift+y": "sync", f: "find", "shift+f": "searchall", "shift+p": "preview", "shift+h": "home", "shift+i": "media", "\\": "files", "=": "larger", "+": "larger", "shift++": "larger", "-": "smaller", 0: "size" };
addEventListener("keydown", (e) => {
  if ($("ask").open) return;
  if (($("settings").open || $("finder").open) && ((e.key === "Tab" && e.ctrlKey) || /^[1-9]$/.test(e.key))) return;
  const mod = mac ? e.metaKey : e.ctrlKey; let run;
  if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") run = () => act("searchall");
  else if (e.ctrlKey && e.key === "Tab") run = () => step(e.shiftKey ? -1 : 1);
  else if (mod && !e.altKey && /^[1-9]$/.test(e.key)) run = () => { const t = e.key === "9" ? tabs.at(-1) : tabs[e.key - 1]; if (t) select(t); };
  else if (!mac && mod && !e.altKey) { const n = keys[(e.shiftKey ? "shift+" : "") + e.key.toLowerCase()]; run = n && (() => act(n)); }
  else if (!mac && e.key === "F11") run = full;
  else if (e.key === "Escape" && narrow.matches && shown()) run = () => side(false);
  if (run) { e.preventDefault(); e.stopPropagation(); run(); }
}, true);
if (mac) listen("menu", (e) => act(e.payload));
// The page itself has no use for the browser's own menu, reload or dropped files.
addEventListener("contextmenu", (e) => { const copying = e.target.closest(".preview") && !e.target.closest("a, img") && !getSelection().isCollapsed; if (!copying && !e.target.closest(".cm-content, input")) e.preventDefault(); });
addEventListener("dragover", (e) => e.preventDefault()); addEventListener("drop", (e) => e.preventDefault());

// MARK: Start

if (!info.mobile) getCurrentWindow().onCloseRequested((e) => { e.preventDefault(); leave(() => invoke("quit")); });
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); }); addEventListener("pagehide", flush); addEventListener("blur", flush);
const back = () => { if (document.hidden || $("ask").open) return; tabs.forEach(check); loadTree(); later(1000); };
addEventListener("focus", back); document.addEventListener("visibilitychange", back);
// On phones the keyboard covers the page unless the page shrinks.
if (info.mobile && visualViewport) { const fit = () => { document.documentElement.style.setProperty("--height", visualViewport.height + "px"); scrollTo(0, 0); }; visualViewport.addEventListener("resize", fit); fit(); }
nightly.addEventListener("change", look); narrow.addEventListener("change", () => side(!narrow.matches && prefs.sidebar));
// The tabs share the Mac's title bar, except in full screen, where the window's buttons are gone.
if (mac) { const w = getCurrentWindow(), r = document.documentElement, fit = async () => r.classList.toggle("full", await w.isFullscreen()); r.classList.add("mac"); w.onResized(fit); fit(); }
if (info.mobile) document.querySelectorAll("[data-tauri-drag-region]").forEach((e) => e.removeAttribute("data-tauri-drag-region"));

side(!narrow.matches && prefs.sidebar);
const known = new Set((function f(l) { return l.flatMap((i) => (i.children ? f(i.children) : [i.path])); })(items = await invoke("tree")));
const names = (function f(l, m = {}) { l.forEach((i) => { m[i.path] = i.title; if (i.children) f(i.children, m); }); return m; })(items);
tabs = prefs.tabs.filter((t) => known.has(t.path)).map((t) => ({ path: t.path, caret: t.caret || 0, title: names[t.path] }));
look(); tick(); cloud("idle");
later(3000);
if (prefs.start === "last" && tabs[prefs.selected]) await select(tabs[prefs.selected], !info.mobile); else goHome();
drawTree();
if (info.test) (await import("./selftest.js")).run(info.test, { app, ed, fonts, hub, auto, pin, goHome, putPrefs, touched, autosync, setAuto, sync, prefs, clock, actions, act, open, close, save, flush, check, side, move, relocate, newEntry, insertFiles, loadTree, tick, titleOf, get tabs() { return tabs; }, get cur() { return cur; }, get items() { return items; } });
