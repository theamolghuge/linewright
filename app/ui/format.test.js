import test from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { mark, link, heading, active } from "./format.js";
// < and > are the ends of the selection.
const at = (s) => { const a = s.indexOf("<"), b = s.indexOf(">") - 1; return EditorState.create({ doc: s.replace(/[<>]/g, ""), selection: { anchor: a, head: b } }); };
const show = (st) => { const { from, to } = st.selection.main, d = st.doc.toString(); return d.slice(0, from) + "<" + d.slice(from, to) + ">" + d.slice(to); };
const eq = (f, a, b) => { const st = at(a), t = f(st); assert.equal(t ? show(st.update(t).state) : null, b, a); };
const bold = (s) => mark(s, 2), italic = (s) => mark(s, 1);
test("bold and italic, on and off", () => {
  eq(bold, "a <word> b", "a **<word>** b"); eq(bold, "a **<word>** b", "a <word> b"); eq(bold, "a <**word**> b", "a <word> b"); eq(bold, "a< word >b", "a **<word>** b".replace("a **", "a **"));
  eq(italic, "**<x>**", "***<x>***"); eq(italic, "***<x>***", "**<x>**"); eq(bold, "***<x>***", "*<x>*"); eq(bold, "*<x>*", "***<x>***"); eq(bold, "<>", "**<>**"); eq(bold, "**<>**", "<>"); eq(bold, "<  >", null);
});
test("several lines", () => {
  eq(bold, "<- one\n\n- [ ] two>", "- **<one**\n\n- [ ] **two>**"); eq(bold, "- **<one**\n- **two>**", "- <one\n- two>"); eq(bold, "<**a**\nb>", "**<a**\n**b>**"); eq(bold, "<**a** b>", "**<a b>**"); eq(bold, "<a **b** c>", "**<a b c>**"); eq(italic, "<a **b** c>", "*<a **b** c>*"); eq(bold, "<2 * 3>", "**<2 * 3>**");
});
test("links", () => {
  eq(link, "see <this> now", "see [this](<https://>) now"); eq(link, "<https://x.org/a>", "[<link text>](https://x.org/a)"); eq(link, "a [<b>](https://x.org) c", "a <b> c"); eq(link, "<a\nb>", null); assert.equal(active(at("![<a>](b.png)")).link, false);
});
test("headings", () => {
  const h = (n) => (s) => heading(s, n);
  eq(h(1), "a <title>", "# a <title>"); eq(h(2), "# <title>", "## <title>"); eq(h(2), "## <title>", "<title>"); eq(h(1), "<a\n\nb>", "# <a\n\n# b>"); eq(h(1), "< >", null);
  assert.deepEqual(active(at("# x **<y>**")), { bold: true, italic: false, link: false, h1: true, h2: false });
});
