// Turns the page into the Markdown that would make it, and back, like the button in the app.
const all = (s, e = document) => [...e.querySelectorAll(s)], root = document.documentElement, main = document.querySelector("main");

// The newest build for the visitor's own system.
const ua = navigator.userAgent, touchMac = /Mac/.test(ua) && navigator.maxTouchPoints > 1;
const mine = /Android/.test(ua) ? "android" : /iPhone|iPad/.test(ua) || touchMac ? "iphone" : /Mac/.test(ua) ? "mac" : /Windows/.test(ua) ? "windows" : /Linux/.test(ua) && !/CrOS/.test(ua) ? "linux" : null;
if (mine) {
  const row = document.getElementById(mine), get = document.getElementById("get"); row.classList.add("yours");
  if (mine !== "iphone") { get.href = row.querySelector("a").href; get.textContent = `Download for ${row.querySelector("th").textContent}`; } // An iPhone can't open the file by itself.
}
const words = (main.textContent.match(/[\p{L}\p{N}][\p{L}\p{N}’'.-]*/gu) || []).length; document.getElementById("count").textContent = `${words} words`;

// The marks are there all along, hidden from sight and from screen readers.
const mark = (text) => { const s = document.createElement("span"); s.className = "m"; s.ariaHidden = "true"; s.textContent = text; return s; };
const wrap = (e, a, b = "") => { e.prepend(mark(a)); if (b) e.append(mark(b)); };
for (const e of all("strong", main)) wrap(e, "**", "**");
for (const e of all("code", main)) wrap(e, "`", "`");
for (const e of all("a", main)) wrap(e, "[", `](${(e.getAttribute("href") || "").replace("https://github.com/theamolghuge/linewright/releases/download/latest/", "")})`);
for (const [s, m] of [["h1", "# "], ["h2", "## "], ["h3", "### "], ["ul:not(.tasks) > li", "- "]]) for (const e of all(s, main)) wrap(e, m);
for (const box of all(".tasks input")) { const m = mark(""), say = () => { m.textContent = box.checked ? "- [x] " : "- [ ] "; }; say(); box.onchange = say; box.before(m); }
for (const f of all("figure", main)) f.append(mark(`![](${f.dataset.src})`));
for (const r of all("tr", main)) { for (const c of r.children) wrap(c, "| "); r.lastElementChild.append(mark(" |")); for (const c of [...r.children].slice(0, -1)) c.append(mark(" ")); }
{ const r = document.createElement("tr"), c = document.createElement("td"); r.className = "m"; r.ariaHidden = "true"; c.textContent = "| --- | --- | --- |"; r.append(c); document.querySelector("thead").append(r); }

function write(on) {
  // The first line in view stays where it is.
  const bar = document.querySelector("header").offsetHeight + 8, lines = all("h1, h2, h3, p, li, tr:not(.m)", main), top = (e) => e.getBoundingClientRect().top;
  const at = scrollY < 40 ? null : lines.find((e) => top(e) >= bar && top(e) < innerHeight * 0.7) || lines.findLast((e) => top(e) < bar), was = at && Math.max(top(at), bar);
  root.classList.toggle("writing", on);
  for (const b of all(".mode")) b.textContent = on ? "Preview" : "Write";
  document.querySelector(".hint").lastChild.textContent = on ? " shows it laid out." : " shows it the way you’d type it.";
  if (at) scrollBy({ top: top(at) - was, behavior: "instant" });
}
for (const b of all(".mode")) { b.hidden = false; b.onclick = () => write(!root.classList.contains("writing")); }
document.querySelector(".hint").hidden = false;
