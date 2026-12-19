const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { createInterface } = require("node:readline");
const src = path.resolve(__dirname, "../../apps/desktop/src-tauri/src");
const sensitive = new RegExp(
  fs.readFileSync(path.join(src, "sensitive.regex"), "utf8").trim(),
  "i",
);
const stages = {
  down: [
    "故障",
    42,
    18,
    0,
    5,
    "五台主機均有 DNS lookup failed，無法解析 GitLab 主機名稱。",
  ],
  partial: [
    "部分恢復",
    13,
    6,
    2,
    3,
    "兩台恢復心跳，另外三台仍有 DNS lookup failed。",
  ],
  blind: ["監控中斷"],
  up: ["恢復", 0, 0, 5, 0, "五台心跳正常，測試建置已通過。"],
};
const sop =
  "演練手冊 RB-17（非公司正式文件）：1. 確認離線主機最後心跳。2. 在受影響主機檢查 GitLab 的 DNS 解析，失敗時交網路組處理。3. 解析恢復後確認 Runner 心跳並執行測試建置，確認佇列清空。";
function snapshot(stage) {
  const [label, queue, minutes, free, offline, log] = stages[stage];
  return {
    stage,
    label,
    queue,
    minutes,
    free,
    offline,
    log,
    at: new Date().toISOString(),
  };
}
function job(s, q, history) {
  const guide = /sop|手冊|流程|步驟|(?<!未)解決|修復|處理|怎麼辦|排查/i.test(q);
  const cause = /原因|為什麼|為何|日誌|log|怎了/i.test(q);
  const status = /狀況|現況|排隊|幾台|數量|狀態|恢復了嗎/.test(q);
  const sources = {};
  if (s.stage === "blind")
    sources.Monitor = "HTTP 503，監控中斷，目前無法查證排隊數量、心跳和日誌。";
  else {
    if (status || (!guide && !cause))
      sources.GitLab =
        "排隊 " +
        s.queue +
        " 件，最久等待 " +
        s.minutes +
        " 分鐘，可用 " +
        s.free +
        " 台，離線 " +
        s.offline +
        " 台。";
    if (cause || !status) sources.RunnerLog = s.log;
  }
  if (guide) sources.Runbook = sop;
  return {
    kind: "chat",
    context:
      "CI-3142 GitLab Runner 合成演練。先前提問僅供辨識追問：" +
      history
        .map((x) => x.question)
        .slice(-2)
        .join("\n"),
    question:
      q +
      "\n" +
      (guide
        ? "依 RB-17 分步回答，標明為演練建議，未執行。"
        : "僅回答當前問題，不重複無關資訊。"),
    required: Object.keys(sources),
    sources,
  };
}
function runtime() {
  const root = path.join(process.env.HOME, ".local/share/oncall-ade/runtime");
  const child = spawn(process.execPath, [path.join(src, "model.cjs")], {
    cwd: root,
    env: {},
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  child.on("error", () => child.stdout.destroy());
  child.stdin.on("error", () => child.kill());
  return {
    async ask(input) {
      const timer = setTimeout(() => child.kill(), 165000);
      try {
        child.stdin.write(JSON.stringify(input) + "\n");
        const { value } = await lines.next();
        const result = JSON.parse(value || "{}");
        if (!result.answer || sensitive.test(result.answer))
          throw Error("無有效回答");
        return result;
      } finally {
        clearTimeout(timer);
      }
    },
    close() {
      child.stdin.end();
    },
  };
}
module.exports = { stages, snapshot, job, runtime, sensitive };
