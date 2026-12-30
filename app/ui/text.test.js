import test from "node:test";
import assert from "node:assert/strict";
import { media, seconds, isMediaLink, findEmbeds, resolve, titleOf, countWords, link, taskMark } from "./text.js";
const eq = assert.deepEqual;
test("media links", () => {
  eq(media("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m5s"), { kind: "youtube", id: "dQw4w9WgXcQ", start: 65 });
  for (const u of ["https://youtu.be/dQw4w9WgXcQ?si=x", "https://m.youtube.com/shorts/dQw4w9WgXcQ", "https://youtube.com/live/dQw4w9WgXcQ"]) eq(media(u).id, "dQw4w9WgXcQ");
  eq(media("https://vimeo.com/channels/a/76979871"), { kind: "vimeo", id: "76979871" });
  eq(media("https://x.org/a.PNG?w=3").kind, "image"); eq(media("/Attachments/a%20b.mp3").kind, "audio");
  for (const u of ["https://example.com", "https://youtube.com/@name", "https://youtube.com/watch?v=<script>x", "https://notyoutube.com/watch?v=dQw4w9WgXcQ", "words"]) eq(media(u), null);
  assert(isMediaLink("https://youtu.be/dQw4w9WgXcQ") && !isMediaLink("see https://youtu.be/dQw4w9WgXcQ") && !isMediaLink("javascript:a.png") && !isMediaLink("/a.png"));
  eq([seconds("90"), seconds("90s"), seconds("1h2m3s"), seconds("abc"), seconds("")], [90, 90, 3723, 0, 0]);
});
test("embeds in text", () => {
  const t = "é ![](a.png) ![x](<b.png> \"t\")\n```\n![](c.png)\n```\n![](d.png)";
  eq(findEmbeds(t).map((e) => e.address), ["a.png", "b.png", "d.png"]);
  eq(t.slice(findEmbeds(t)[0].from, findEmbeds(t)[0].to), "![](a.png)");
  eq(findEmbeds(link("https://x.org/a_(b).png")).length, 1);
});
test("tasks", () => { for (const [l, n] of [["- [ ] a", 3], ["  12. [x] a", 7], ["> - [X] a", 5], ["- - [ ] a", 5], ["[ ] a", -1], ["- [y] a", -1], ["- a [ ] b", -1], ["- [ ]", -1]]) eq(taskMark(l), n, l); });
test("paths", () => {
  eq(resolve("/Attachments/a%20b.png", "Trips/n.md"), "Attachments/a b.png"); eq(resolve("p.png", "Trips/n.md"), "Trips/p.png"); eq(resolve("../p.png", "Trips/n.md"), "p.png");
  for (const a of ["../../etc/x.png", "/../x.png", "%2e%2e/%2e%2e/x.png", "/.git/config", "/"]) eq(resolve(a, "Trips/n.md"), null);
});
test("titles and words", () => {
  eq(titleOf("a/Plan.v2.md", "x"), "Plan.v2"); eq(titleOf("2026-12-30 10.00.00.md", "\n![](a.png)\n# Hello *you*\n"), "Hello *you"); eq(titleOf("2026-12-30 10.00.00 2.md", ""), "");
  eq(countWords("Don’t stop. It's 3.5 well-known é̂a ![](http://a b/c.png)"), 6); eq(countWords(""), 0); assert(countWords("今日は良い天気") > 1);
});
