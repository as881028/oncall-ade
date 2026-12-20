// Isolated stdio MCP. All results are fictional facts, never an answer key.
const fs = require("node:fs");
const readline = require("node:readline");
const [audit, pids] = process.argv.slice(2);
if (!audit) throw Error("Usage: node desk.cjs <audit-file> [pid-file]");
if (pids) {
  const row = {pid: process.pid, ppid: process.ppid};
  fs.appendFileSync(pids, JSON.stringify(row) + "\n", {mode: 0o600});
}
const records = new Map([
  ["LAB-701", {
    lookup_ticket: {
      build: "建置 8416，掃描結果為阻擋",
      image: "映像 iris:5.4.0 含 reedpack 3.7.1",
      policy: "發佈檢查要求 reedpack 至少 3.7.4",
      deployment: "網段欄位空白，申請人留言提到可能會對外提供下載。",
    },
    lookup_history: {
      history: [{key: "ARCH-650", summary: "同一基底映像曾核准一次例外，限內部網段的單次發佈。"}],
      policy: "例外按建置分別審核。無修補映像時需附部署網段與掃描報告。",
    },
    lookup_catalog: {error: "映像目錄回應解析失敗，本次未取得版本清單。"},
  }],
  ["LAB-702", {
    lookup_ticket: {
      build: "建置 8623，應用程式升版後的掃描仍阻擋發佈",
      image: "實際建置使用 iris:5.4.0，隨附 reedpack 3.7.1",
      policy: "發佈檢查要求 reedpack 至少 3.7.4",
    },
    lookup_history: {
      changes: ["本案上次只調整應用程式相依套件。", "基底映像標籤固定在 iris:5.4.0。"],
      policy: "只有沒有合規基底映像時，才受理例外申請。",
    },
    lookup_catalog: {
      channel: "穩定版，與本案執行環境相容",
      releases: ["iris:5.4.1 隨附 reedpack 3.7.2", "最新版 iris:5.4.3 隨附 reedpack 3.7.5"],
    },
  }],
  ["LAB-703", {
    lookup_ticket: {
      build: "建置 8831，編譯及封裝均成功",
      log: "14:12 上傳失敗，HTTP 401\n14:15 再試上傳，HTTP 401\n發佈端回報「token 已過期」。",
      link: "https://artifacts.example.invalid/runs/8831",
    },
    lookup_history: {
      timeline: ["先前中斷期間上傳回傳 HTTP 503。", "儲存服務於 11:20 恢復，14:00 至 14:30 探測全數正常。"],
    },
    lookup_catalog: {
      identity: "雲雀發佈身分的寫入權限仍有效",
      access: "當日 14:00 發佈授權到期，未見後續換發紀錄。",
      health: "同時段其他發佈身分可正常上傳。",
    },
  }],
]);

const descriptions = {
  lookup_ticket: "讀取本案詳情與建置紀錄。",
  lookup_history: "讀取本案已授權的歷史摘要與規則，無法取得其他 Ticket 全文。",
  lookup_catalog: "查詢本案對應的映像或服務目錄及其當前狀態。",
};
const tools = Object.entries(descriptions).map(([name, description]) => ({
  name, description: description + "只傳入目前調查的 Ticket 編號。",
  annotations: {readOnlyHint: true, destructiveHint: false, openWorldHint: false},
  inputSchema: {
    type: "object", required: ["id"], additionalProperties: false,
    properties: {id: {type: "string", description: "本案的 Ticket 編號"}},
  },
}));

function lookup({name, arguments: args} = {}) {
  const record = records.get(args?.id);
  const tool = Object.hasOwn(descriptions, name) ? name : null;
  const data = tool && record && Object.keys(args).length === 1 && record[tool];
  const status = !data ? "denied" : data.error ? "unavailable" : "ok";
  const ok = status === "ok";
  const id = record ? args.id : null;
  fs.appendFileSync(audit, JSON.stringify({id, tool, ok, status}) + "\n", {mode: 0o600});
  const text = ok ? JSON.stringify({key: id, ...data}) :
    data?.error || "查詢未授權或參數不符。";
  return {isError: !ok, content: [{type: "text", text}]};
}

readline.createInterface({input: process.stdin}).on("line", line => {
  const {id, method, params} = JSON.parse(line);
  if (id == null) return;
  const response = {jsonrpc: "2.0", id};
  switch (method) {
    case "initialize":
      response.result = {
        protocolVersion: params.protocolVersion, capabilities: {tools: {}},
        serverInfo: {name: "desk", version: "1.0.0"},
      };
      break;
    case "ping": response.result = {}; break;
    case "tools/list": response.result = {tools}; break;
    case "tools/call": response.result = lookup(params); break;
    default: response.error = {code: -32601, message: "Unknown method"};
  }
  console.log(JSON.stringify(response));
});
