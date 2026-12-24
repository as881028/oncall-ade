// Read only synthetic case receipts. No model, network request or executable content.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const tickets = require("./cases.cjs");
const [out, ...paths] = process.argv.slice(2);
assert(out && paths.length === tickets.length*2,
  "Usage: node report.cjs new-report.html direct-*.json ade-*.json");
const records = paths.map(path => JSON.parse(fs.readFileSync(path, "utf8")));
const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const text = s => "<p>" + escape(s) + "</p>";

function receipt(id, route) {
  const entries = records.filter(r => r.id === id && r.route === route);
  assert.equal(entries.length, 1, "One receipt per Ticket and route required");
  const [r] = entries;
  assert(r.receipt.answer?.trim() && !r.receipt.error, id + " missing final provider text");
  assert(r.receipt.tools.some(t => t.name === "skill" && t.status === "completed"));
  assert(r.calls.every(call => call.id === id && call.status !== "denied"));
  assert.deepEqual(r.calls.map(c => c.tool).sort(), ["lookup_catalog","lookup_history","lookup_ticket"]);
  return r;
}

const sections = tickets.map(({id,title,question}) => {
  const a = receipt(id,"direct"), b = receipt(id,"ade");
  assert.equal(a.receipt.model,b.receipt.model);
  assert.equal(a.receipt.agent,b.receipt.agent);
  const signals = run => run.calls.map(c => c.tool+"="+c.status).sort();
  assert.deepEqual(signals(a),signals(b));
  const saved = b.ade;
  assert(saved.id === id && saved.question === question && saved.answer.trim());
  const verified = saved.state === "done" && saved.evidence.some(s => s.startsWith("MCP OpenCode"));
  const provisional = saved.issue?.text === saved.answer && !saved.evidence.length && (
    (saved.state === "received" && saved.issue.received) ||
    (saved.state === "blocked" && saved.answer.startsWith("AI 初判"))
  );
  assert(verified || provisional, id+" has no usable ADE result");
  const fields = (saved.gap ? "<h4>待確認事項</h4>"+text(saved.gap) : "") +
    (saved.next ? "<h4>下一步</h4>"+text(saved.next) : "") +
    (saved.evidence.length ? "<details><summary>檢視 ADE 留存依據</summary>"+
      text(saved.evidence.join("\n"))+"</details>" : "");
  const status = verified ? "有本案引文" : "初判待核對";
  const successful = a.calls.filter(c => c.ok).length;
  console.log(id,status,"direct",a.elapsed+"s","ADE",b.elapsed+"s",signals(a).join(" "));
  return '<section id="'+id+'"><h2>'+id+"　"+escape(title)+"</h2>"+text(question)+
    "<small>"+escape(a.receipt.model)+"　·　兩路各查三項工具，"+successful+" 項成功</small>"+
    '<div class="columns"><article><h3>直接使用 OpenCode　'+Number(a.elapsed)+" 秒</h3>"+
    text(a.receipt.answer)+"</article><article><h3>ADE　"+Number(b.elapsed)+" 秒　"+status+"</h3>"+
    text(saved.answer)+fields+"<details><summary>檢視 ADE 收到的模型原文</summary>"+
    text(b.receipt.answer)+"</details></article></div></section>";
});
const doc = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>OpenCode 與 ADE 同題對照</title>
<style>
body{margin:auto;max-width:1350px;font:16px/1.7 system-ui,sans-serif;background:#f5f7fa;color:#152c43;padding:3vw}
h1,h2,h3,h4,p{margin:0 0 .7em}p{white-space:pre-wrap;overflow-wrap:anywhere}h3{color:#006a68}
small,summary,a{color:#275779}a{margin-right:1.5em}section{margin-top:2.4em}
.columns{margin-top:1em;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.2em}
article{background:white;border:1px solid #dde4eb;border-top:4px solid #15679b;border-radius:9px;padding:1.2em}
article+article{border-top-color:#008279}details{margin-top:1em}summary{cursor:pointer;font-weight:600}
@media(max-width:850px){.columns{grid-template-columns:1fr}}
</style><main><h1>OpenCode 與 ADE 同題對照</h1>
<p>使用 ChatGPT 訂閱、相同的唯讀 Skill、合成 MCP 和虛構 Ticket。左側保留 OpenCode 回答原文，右側顯示 ADE 寫入工作區的內容。展開右側可核對模型交給 ADE 的原文。所有草稿均未送出。</p>
<p>每題各取一次完成的回覆。秒數包含啟動與查案時間，僅供參考。程式核對模型、Agent、工具和回覆狀態，內容正確性由人工檢視。</p>
<nav>${tickets.map(t=>'<a href="#'+t.id+'">'+t.id+'</a>').join("")}</nav>
${sections.join("\n")}</main></html>`;
fs.writeFileSync(out,doc,{flag:"wx",mode:0o600});
