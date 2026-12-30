import test from "node:test";
import assert from "node:assert/strict";
import { rank, where, snippet, marked } from "./search.js";
const n = (title, text = "", time = 0) => ({ title, text, lower: text.toLowerCase(), time }), names = (q, l) => rank(q, l).map((x) => x.title);
test("best names first, then text, then newest", () => {
  const l = [n("Replant", "", 9), n("Shopping", "a plan for tea", 1), n("Garden plan"), n("Plan"), n("Planets"), n("Old", "plan", 0), n("Other", "nothing")];
  assert.deepEqual(names("plan", l), ["Plan", "Planets", "Garden plan", "Replant", "Shopping", "Old"]);
  assert.deepEqual(names("TEA shop", l), ["Shopping"]); assert.deepEqual(names("plan zebra", l), []); assert.deepEqual(names("  ", l), []); assert.deepEqual(names("(", l), []);
});
test("where it matches", () => {
  const t = "# One\n\nThe **quick** fox ![](x.png) ran"; const h = where("quick fox", t.toLowerCase());
  assert.equal(t.slice(h.at, h.at + h.length), "quick"); assert.equal(snippet(t, h), "The **quick** fox  ran"); assert.equal(where("zebra", t), null); assert.equal(snippet(t, null), "");
  assert(snippet("x".repeat(500) + "needle" + "y".repeat(500), { at: 500, length: 6 }).length < 170);
});
test("marking", () => { assert.deepEqual(marked("A plan (b)", "PLAN (b"), [["A ", false], ["plan", true], [" ", false], ["(b", true], [")", false]]); assert.deepEqual(marked("abc", ""), [["abc", false]]); });
