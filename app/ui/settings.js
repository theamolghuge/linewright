// The Settings window. Everything applies as soon as it's changed.
import { icon } from "./icons.js";
import { commands } from "./commands.js";

const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const row = (title, about, ...control) => h("div", { className: "set" }, h("div", {}, h("b", { textContent: title }), about ? h("small", { textContent: about }) : null), ...control);
const button = (textContent, onclick, className = "tonal") => h("button", { type: "button", className, textContent, onclick });
function choice(label, options, value, pick, style) {
  const g = h("div", { className: "choices", role: "radiogroup", ariaLabel: label });
  options.forEach(([v, name]) => { const b = button(name, () => { for (const x of g.children) x.ariaChecked = String(x === b); pick(v); }, "choice"); b.role = "radio"; b.ariaChecked = String(v === value); style?.(b, v); g.append(b); });
  return g;
}
const toggle = (label, on, set) => { const i = h("input", { type: "checkbox", className: "switch", checked: on, ariaLabel: label }); i.role = "switch"; i.onchange = () => set(i.checked); return i; };

/** `c` is what Settings may change: { prefs, fonts, info, invoke, open, look, status, keep, minutes, size, command }. */
export function makeSettings(d, c) {
  const { prefs } = c, mac = c.info.os === "macos";
  const pages = {
    appearance: ["Appearance", "palette", () => {
      const value = h("output", { textContent: prefs.size }), slider = h("input", { type: "range", min: 12, max: 48, value: prefs.size, ariaLabel: "Text size" });
      slider.oninput = () => { c.size(+slider.value); value.textContent = slider.value; };
      return [row("Theme", "", choice("Theme", [["auto", "System"], ["light", "Light"], ["dark", "Dark"]], prefs.look, (v) => { prefs.look = v; c.look(); })),
        row("Typeface", "For your writing and its preview", choice("Typeface", Object.keys(c.fonts).map((f) => [f, f]), prefs.font, (v) => { prefs.font = v; c.look(); }, (b, f) => { b.style.fontFamily = c.fonts[f]; })),
        row("Text size", "", h("div", { className: "slide" }, slider, value)), h("p", { className: "sample", textContent: "The quick brown fox jumps over the lazy dog." })];
    }],
    writing: ["Writing", "edit", () => [
      row("When Linewright opens", "", choice("When Linewright opens", [["home", "Home"], ["last", "Where I left off"]], prefs.start, (v) => { prefs.start = v; c.keep(); })),
      row("Forward only", "Turns off delete and undo, so you keep going", toggle("Forward only", prefs.forward, (v) => { prefs.forward = v; c.status(); c.keep(); })),
      row("Word count", "Show it below the page", toggle("Word count", prefs.words, (v) => { prefs.words = v; c.status(); c.keep(); })),
      h("h3", { textContent: "Commands" }), h("p", { textContent: "Type / while writing to open the menu, or type a whole command and press Enter." }),
      h("dl", { className: "keys" }, ...commands.map((x) => h("div", {}, h("dt", {}, icon(x.icon), x.name), h("dd", {}, h("kbd", { textContent: "/" + x.keys[0] }))))),
    ]],
    timer: ["Timer", "timer", () => [
      row("Session length", "Start it from ⋮ or by typing /timer. Everything but the page fades while it runs", choice("Session length", [5, 10, 15, 20, 30, 45, 60].map((m) => [m, `${m} min`]), prefs.minutes, c.minutes)),
      row("Sound", "Play a chime when time’s up", toggle("Sound", prefs.chime, (v) => { prefs.chime = v; c.keep(); })),
    ]],
    sync: ["GitHub sync", "cloud", () => {
      const box = h("div", {}, h("p", { textContent: "Checking…" }));
      c.state().then((s) => box.replaceChildren(
        row("Repository", s.repo || "Not connected yet", button(s.repo ? "Change…" : "Connect…", () => { d.close(); c.command("connect"); }, s.repo ? "tonal" : "filled")),
        row("Account", s.signed_in ? "Signed in on this device" : "Not signed in"),
        ...(s.repo ? [(() => { const t = toggle("Sync automatically", prefs.autosync, async (v) => { t.disabled = true; t.checked = await c.setAuto(v); t.disabled = false; }); return row("Sync automatically", "About half a minute after you stop writing, and every few minutes while the app is open. For this device only.", t); })(), row("Sync now", "Uploads your writing folder and brings down changes", button("Sync", () => { d.close(); c.command("sync"); }, "filled")), row("On GitHub", "", button("Open repository", () => c.open(`https://github.com/${s.repo}`)))] : [])),
      (e) => box.replaceChildren(h("p", { textContent: String(e) })));
      return [box, h("p", { textContent: "Unless you turn on automatic sync, your notes are only uploaded when you press Sync." })];
    }],
    ...(!c.info.mobile && { shortcuts: ["Shortcuts", "keyboard", () => [h("dl", { className: "keys" }, ...[["New entry", "N"], ["Close tab", "W"], ["Reopen closed tab", "⇧T"], ["Preview", "⇧P"], ["Find and replace", "F"], ["Search everything", "K"], ["Home", "⇧H"], ["Bold", "B"], ["Italic", "I"], ["Insert picture or media", "⇧I"], ["New folder", "⇧N"], ["Show or hide files", mac ? "⌃S" : "\\"], ["Larger text", "+"], ["Smaller text", "−"], ["Sync with GitHub", "⇧Y"], ["Settings", ","]]
      .map(([n, k]) => h("div", {}, h("dt", { textContent: n }), h("dd", {}, h("kbd", { textContent: mac ? (k[0] === "⌃" ? "⌃⌘" + k.slice(1) : k[0] === "⇧" ? "⇧⌘" + k.slice(1) : "⌘" + k) : "Ctrl+" + k.replace("⇧", "Shift+") })))))]] }),
  };
  d.tabIndex = -1;
  let now = "appearance";
  const nav = h("nav", { ariaLabel: "Settings" }), title = h("h2"), body = h("div", { className: "body" });
  const show = (id) => { now = id; title.textContent = pages[id][0]; body.replaceChildren(...pages[id][2]()); body.scrollTop = 0; for (const b of nav.querySelectorAll("button")) b.ariaCurrent = String(b.dataset.page === id); };
  nav.append(h("h1", { textContent: "Settings" }), ...Object.entries(pages).map(([id, [name, pic]]) => { const b = h("button", { type: "button", onclick: () => show(id) }, icon(pic), name); b.dataset.page = id; return b; }));
  const x = h("button", { type: "button", className: "round", title: "Close", ariaLabel: "Close settings", onclick: () => d.close() }, icon("close"));
  d.append(nav, h("section", {}, h("header", {}, title, x), body));
  d.addEventListener("pointerdown", (e) => { if (e.target === d) d.close(); });
  return { open(id = now) { show(pages[id] ? id : now); if (!d.open) d.showModal(); d.focus(); nav.querySelector("[aria-current=true]").scrollIntoView({ inline: "nearest", block: "nearest" }); }, refresh() { if (d.open) show(now); } };
}
