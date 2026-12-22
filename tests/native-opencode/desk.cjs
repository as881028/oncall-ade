// Local stdio MCP with read-only tools. The test records the process IDs
// at startup to check for leaked OpenCode and MCP processes after shutdown.
const assert = require("node:assert/strict");
require("node:fs").appendFileSync(process.argv[2], process.ppid + " " + process.pid + "\n");
if(require("node:fs").existsSync(process.argv[2]+".stubborn")) {
  require("node:child_process").spawn(process.execPath,[require("node:path").join(__dirname,"cleanup-child.cjs"),process.argv[2]],{stdio:"ignore"});
}
const lines = require("node:readline").createInterface({ input: process.stdin });
const fields = {ticket: "id", monitor: "id", search: "keywords", manual: "keywords"};
const tools = Object.entries(fields).map(([name, field]) => ({
  name, description: "Read synthetic " + name,
  annotations: { readOnlyHint: true, destructiveHint: false },
  inputSchema: { type: "object", properties: { [field]: { type: "string" } }, required: [field], additionalProperties: false },
}));
lines.on("line", async line => {
  const { id, method, params } = JSON.parse(line);
  if (id == null) return;
  let result;
  if (method === "initialize") {
    result = {
      protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: "desk", version: "1.0.0" },
    };
  } else if (method === "tools/list") result = { tools };
  else if (method === "tools/call") {
    if(params.name==="ticket" && require("node:fs").existsSync(process.argv[2]+".slow")) await new Promise(resolve=>setTimeout(resolve,2500));
    let text;
    if (params.name === "search" || params.name === "manual") {
      assert(!("ADE_OPENCODE_REFERENCE_TOOLS" in process.env), "ADE receipt classification leaked to MCP");
      assert(["服務延遲", "格式隔離", "來源暫停", "正文短版", "未知欄位"].includes(params.arguments.keywords));
      assert.deepEqual(Object.keys(params.arguments), ["keywords"]);
      const history = params.name === "search";
      text = JSON.stringify(params.arguments.keywords === "來源暫停"
        ? {isError: true, content: [{type: "text", text: "合成來源暫停"}]}
        : params.arguments.keywords === "未知欄位" ? {token:"SYNTHETIC_RESTRICTED_SENTINEL"}
        : params.arguments.keywords === "格式隔離"
        ? (history ? {message: "合成來源格式尚未支援"} : {document: {text: "合成 SOP 尚未分類"}})
        : !history ? {kb:"SYNTHETIC_SOP_SOURCE", result:("GitLab token expired. Authorization header missing. " + "Review current service status. ".repeat(1200)).slice(0,params.arguments.keywords === "正文短版" ? 4096 : 24*1024)}
        : {
        kb: {kind: history ? "history" : "sop", url: "https://example.com/docs%20index"},
        result: {results: [history ? {key: "ARCH-901", summary: "ARCH-901 前例曾調整節點 https://example.com/runbook%20v2；GitLab token expired. Authorization header missing."}
          : {key: "ARCH-902", summary: "手冊範例曾重啟節點 https://example.com/sop 版本 %76%32"}]},
      });
    } else {
      const issue = params.arguments.id;
      const duration = ["OPS-402", "REL-4827"].includes(issue) ? 608 : 231;
      text = params.name === "ticket" ? issue + " 工單延遲" : issue + " 監控 " + duration + "ms";
      const file = process.argv[2] + ".shift";
      if (require("node:fs").existsSync(file)) {
        const row = JSON.parse(require("node:fs").readFileSync(file, "utf8"))[issue];
        assert(row && typeof row[params.name] === "string", "Not assigned in this snapshot");
        text = row[params.name];
      }
    }
    if(params.name==="ticket" && require("node:fs").existsSync(process.argv[2]+".entry")) {
      const entry=JSON.parse(require("node:fs").readFileSync(process.argv[2]+".entry","utf8"));
      if(entry.route==="manual")text=params.arguments.id+" "+entry.term;
      if(entry.gap?.kind==='foreign')text='OTHER-999 合成他案內容';
    }
    if(params.name==="search" && require("node:fs").existsSync(process.argv[2]+".entry")) {
      const entry=JSON.parse(require("node:fs").readFileSync(process.argv[2]+".entry","utf8"));
      if(entry.route==="feedback") {const data=JSON.parse(text);data.result.results[0].summary=entry.term+"。前例回饋記錄";text=JSON.stringify(data);}
    }
    if(params.name==='manual' && require('node:fs').existsSync(process.argv[2]+'.entry')) {
      const entry=JSON.parse(require('node:fs').readFileSync(process.argv[2]+'.entry','utf8'));
      if(entry.sopBody)text=JSON.stringify({result:entry.sopBody});
      else if(entry.gap)text=JSON.stringify({result:entry.gap.kind==='foreign'?'OTHER-999 合成他案內容':(entry.gap.kind.includes('trusted')?'維護作業狀態待核對':entry.term)+'。合成手冊建議核對變更時序及服務健康。'});
    }
    const terminologyFile = process.argv[2] + ".terminology";
    if ((params.name === "search" || params.name === "manual") && require("node:fs").existsSync(terminologyFile)) {
      const term = JSON.parse(require("node:fs").readFileSync(terminologyFile,"utf8"));
      const data = JSON.parse(text);
      if (params.name === "search") data.result.results[0].summary = term + "。前例曾調整節點";
      else data.result = term + "。" + " ".repeat(24*1024 - Buffer.byteLength(term + "。"));
      text = JSON.stringify(data);
    }
    if(params.name==="ticket" && require("node:fs").existsSync(process.argv[2]+".isolation"))text=params.arguments.id+" 合成來源回合"+JSON.parse(require("node:fs").readFileSync(process.argv[2]+".isolation","utf8"))[params.arguments.id];
    if (params.name === "search" && require("node:fs").existsSync(process.argv[2] + ".feedback-reference")) {
      const data = JSON.parse(text);
      if (data.kb?.kind === "history") { data.kb.kind = "feedback"; text = JSON.stringify(data); }
    }
    if (params.name === "search" && require("node:fs").existsSync(process.argv[2] + ".history-alias")) {
      const data = JSON.parse(text);
      if (data.result?.results) {
        data.result.results = data.result.results.map(({key, summary}) => ({ticket_id: key, title: summary}));
        text = JSON.stringify(data);
      }
    }
    if (params.name === "manual" && require("node:fs").existsSync(process.argv[2] + ".sop-plain")) {
      const data = JSON.parse(text);
      if (typeof data.result === "string") text = JSON.stringify(data.result.trim());
    }
    result = { content: [{ type: "text", text }] };
  } else if (method === "ping") result = {};
  else {
    console.log(JSON.stringify({ id, jsonrpc: "2.0", error: { code: -32601, message: "No method" } }));
    return;
  }
  console.log(JSON.stringify({ id, result, jsonrpc: "2.0" }));
});
