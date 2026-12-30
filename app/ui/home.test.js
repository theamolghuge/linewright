import test from "node:test";
import assert from "node:assert/strict";
import { brief, when } from "./home.js";
import { gist } from "./text.js";
test("when", () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime(), t = (...a) => when(new Date(...a).getTime(), now, "en");
  assert.deepEqual([when(now, now, "en"), t(2026, 11, 30, 14, 55), t(2026, 11, 30, 9, 0), t(2026, 11, 29, 23, 0), t(2026, 11, 26, 9, 0), t(2026, 10, 2), t(2025, 4, 1)], ["Just now", "5 minutes ago", "6 hours ago", "Yesterday", "4 days ago", "Nov 2", "May 1, 2025"]);
});
test("gist", () => {
  assert.equal(gist("# Garden *plan*\n\n![](x.png)\n- [ ] **Buy** [beans](https://x.org) for [[Trips|the trip]]\n> soon", "Garden *plan*"), "Buy beans for the trip soon");
  assert.equal(gist("Plan\n\n| Day | Place |\n| --- | :-: |\n| Sat | Alfama |\nthen home", "Plan"), "Day Place Sat Alfama then home");
  assert.equal(gist("Line\nLine", "Line"), "Line"); assert.equal(gist("body", "Named"), "body"); assert(gist("word ".repeat(200), "x").length <= 200); assert.equal(gist("", "New entry"), "");
});
test("brief", () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime(), t = (...a) => brief(new Date(...a).getTime(), now, "en");
  assert.deepEqual([brief(now, now, "en"), t(2026, 11, 30, 14, 55), t(2026, 11, 30, 9, 0), t(2026, 11, 29, 23, 0), t(2026, 10, 2), t(2025, 4, 1)], ["now", "5m", "6h", "1d", "Nov 2", "May 2025"]);
});
