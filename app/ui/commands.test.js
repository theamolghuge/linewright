import test from "node:test";
import assert from "node:assert/strict";
import { commands, matching, rewrite, linkTo } from "./commands.js";
const c = (k) => commands.find((x) => x.keys.includes(k)), show = (k, before = "", after = "", above) => { const r = rewrite(c(k), before, after, above); return r.text.slice(0, r.from) + "<" + r.text.slice(r.from, r.to) + ">" + r.text.slice(r.to); };
test("every command has its own names", () => { const k = commands.flatMap((x) => x.keys); assert.equal(new Set(k).size, k.length); });
test("matching", () => {
  assert.equal(matching("").length, commands.length); assert.equal(matching("h1")[0].name, "Heading 1"); assert.equal(matching("LINK")[0].name, "Web link"); assert.equal(matching("head").length, 4); assert.equal(matching("zzz").length, 0);
});
test("kinds of line", () => {
  assert.equal(show("h1"), "# <>"); assert.equal(show("h1", "Title "), "# Title<>"); assert.equal(show("h2", "# Title "), "## Title<>"); assert.equal(show("h1", "", "Title"), "# <>Title");
  assert.equal(show("todo", "  - buy "), "  - [ ] buy<>"); assert.equal(show("text", "- [x] buy "), "buy<>"); assert.equal(show("h1", "- "), "# <>"); assert.equal(show("quote", "12 "), "> 12<>");
});
test("links to notes", () => {
  const a = { path: "a.md", title: "Plan" }, b = { path: "T/b.md", title: "plan" }, c = { path: "c.md", title: "Q [1] | x" }, all = [a, b, c];
  assert.deepEqual([linkTo(a, [a, c]), linkTo(b, all), linkTo(c, all)], ["Plan", "T/b.md|plan", "c.md|Q [1 x"]);
});
test("things put in", () => {
  assert.equal(show("bold", "a ", "b"), "a **<>**b"); assert.equal(show("link"), "[<text>](https://)"); assert.equal(show("note"), "[[<>]]"); assert.equal(show("timer", "a "), "a <>");
  assert.equal(show("code"), "```\n<>\n```\n"); assert.equal(show("hr", "", "", "words"), "\n---\n<>"); assert.equal(show("hr", "words "), "words\n\n---\n<>");
  assert.equal(show("table"), "| <Column 1> | Column 2 |\n| --- | --- |\n|  |  |\n");
});
