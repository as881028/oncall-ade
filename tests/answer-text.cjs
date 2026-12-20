const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createRequire} = require("node:module");
const path = require("node:path");
const vm = require("node:vm");

const source = path.resolve(__dirname, "../apps/desktop/src/AnswerText.tsx");
const app = createRequire(source);
const React = app("react");
const {renderToStaticMarkup} = app("react-dom/server");
const build = app("esbuild").buildSync({
  entryPoints: [source], bundle: true, platform: "node", format: "cjs",
  loader: {".css": "empty"}, packages: "external", write: false,
});
const component = {exports: {}};
vm.runInNewContext(build.outputFiles[0].text, {module: component, require: app});
const render = text => renderToStaticMarkup(React.createElement(component.exports.AnswerText, {text}));

test("plain answers retain line breaks, spacing, IDs and unmatched delimiters", () => {
  const text = "LAB-103  查證中\r\n  SVC__QA__BUILD 有 2 筆\r\n\r\n需確認 | 尚無結論 **";
  assert.ok(render(text).includes("<p>" + text.replaceAll("\r\n", "\n") + "</p>"));
});

test("headings, emphasis, lists and inline code format without rewriting the answer", () => {
  const html = render("## **處理建議**\n- 保留 `**原文**`\n- **核對 `LAB-104`**\n3. 追問\n5. 回覆");
  assert.match(html, /<h2><strong>處理建議<\/strong><\/h2>/);
  assert.match(html, /<ul><li>保留 <code>\*\*原文\*\*<\/code><\/li><li><strong>核對 <code>LAB-104<\/code><\/strong><\/li><\/ul>/);
  assert.match(html, /<ol><li value="3">追問<\/li><li value="5">回覆<\/li><\/ol>/);
});

test("fences keep code literal, including partial replies and shorter nested fences", () => {
  const html = render("````sh\n  # **ok**\n```\n  <log>\n````\n**結尾**");
  assert.ok(html.includes("<code>  # **ok**\n```\n  &lt;log&gt;</code></pre>"));
  assert.ok(html.includes("<strong>結尾</strong>"));
  assert.ok(render("~~~\n- **未完成**").includes("~~~\n- **未完成**"));
});

test("tables keep empty cells, literal pipes and extra fields on malformed rows", () => {
  const html = render("| 項目 | 訊息 |\n| :--- | ---: |\n| **範圍** | `a|b` |\n| a\\|b |  |\n| A | B | C |\n結束");
  assert.match(html, /<th scope="col">項目<\/th><th scope="col">訊息<\/th>/);
  assert.match(html, /<td><strong>範圍<\/strong><\/td><td><code>a\|b<\/code><\/td>/);
  assert.match(html, /<td>a\|b<\/td><td><\/td>/);
  assert.ok(html.includes("| A | B | C |\n結束"));
  assert.ok(render("A | B\n--- | ---\n1 | 2").includes("<td>2</td>"));
  assert.doesNotMatch(render("A | B\n--- | --- | ---\n1 | 2"), /<table/);
});

test("untrusted HTML, URLs, Markdown links and images remain inert in every block", () => {
  const payload = '<img src="https://example.invalid/x" onerror="alert(1)"><script>run()</script>';
  const html = render([
    "### " + payload, "- **" + payload + "**", "`" + payload + "`",
    "```html", payload, "```", "| A | B |", "| --- | --- |", "| " + payload + " | ok |",
    "[外部](https://example.invalid/) ![圖](https://example.invalid/x) [x](javascript:alert(1))",
    '<a href="https://example.invalid/">連結</a><style>@import url(https://example.invalid/);</style>',
  ].join("\n"));
  assert.equal(html.match(/&lt;img/g)?.length, 5);
  assert.ok(html.includes("[外部](https://example.invalid/) ![圖](https://example.invalid/x)"));
  assert.doesNotMatch(html, /<(?:a|img|script|style|link|svg|iframe|object|video|audio|source)\b/i);
  assert.doesNotMatch(html, /<[^>]+\s(?:src|href|style|on\w+)=/i);
});
