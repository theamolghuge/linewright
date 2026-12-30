import test from "node:test";
import assert from "node:assert/strict";
import { render, slug } from "./preview.js";
const has = (md, ...parts) => { const h = render(md); for (const p of parts) assert(h.includes(p), `${p}\nnot in\n${h}`); };
const lacks = (md, re) => assert.doesNotMatch(render(md), re);
test("ordinary Markdown", () => {
  has("# Hi *you*", '<h1 data-line="0">Hi <em>you</em></h1>'); has("a\nb", "a<br>"); has("| a |\n|---|\n| b |", "<table", "<td>b</td>"); has("~~x~~ https://x.org/a", "<s>x</s>", 'href="https://x.org/a"');
  has("```js\na < b\n```", "a &lt; b"); lacks("plain example.com", /<a/);
});
test("tasks", () => { has("- [x] done\n- [ ] not", 'data-task="0" checked> done', 'data-task="1"> not'); lacks("[x] no list", /<input/); });
test("note links", () => {
  has("see [[Garden plan|the plan]] and [[A \"b\" <i>]]", 'data-note="Garden plan">the plan</a>', 'data-note="A &quot;b&quot; &lt;i&gt;"'); lacks("`[[code]]`", /data-note/);
});
test("pictures become embeds", () => { has('![a "b"](/Attachments/a%20b.png)', 'data-embed="/Attachments/a%20b.png"', 'data-alt="a &quot;b&quot;"'); lacks("![](https://x.org/a.png)", /<img/); });
test("notes can’t run code", () => {
  lacks("<script>x</script>\n\n<img src=x onerror=y>\n\na <b onclick=x>b</b>", /<(script|img|b)\b/);
  for (const u of ["javascript:x", "JaVaScRiPt:x", "vbscript:x", "data:text/html,x"]) { lacks(`[a](${u})`, /href/); lacks(`![a](${u})`, /data-embed/); }
});
test("heading addresses", () => assert.equal(slug("What’s next, José?"), "whats-next-josé"));
