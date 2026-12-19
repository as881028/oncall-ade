// Run one arm at a time. No workspace, Jira data, or chat logs are read.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { createHash } = require("node:crypto");
const arm = process.argv[2];
if (!["qwen", "subscription"].includes(arm) ||
    (arm === "subscription" && process.argv[3] !== "--use-subscription")) {
  throw Error("Choose qwen or subscription --use-subscription");
}
const bridge = fs.readFileSync(require.resolve("../apps/desktop/src-tauri/src/model.cjs"), "utf8");
const root = path.join(require("node:os").homedir(), ".local/share/oncall-ade/runtime");
const ci = "CI-3142 未結，最後查證 09:09。";
const rel = "REL-4827 未結，目標 stage。";
const before = {
  GitLab: "09:09 排隊 42 件，最久等待 18 分鐘。可用 0 台，離線 5 台。之後缺少監控樣本。",
  "Azure DevOps": "建置 842 成功，產物 release-42。",
  Harbor: "09:08 release-42 讀取失敗，HTTP 403。服務可連線。",
  PromoteWorkflow: "發布 418 停在下載 release-42，尚未部署。",
};
const after = {
  ...before,
  Harbor: "09:08 HTTP 403，09:10 讀取 release-42 HTTP 200。HARBOR-403 告警已解除。",
  PromoteWorkflow: "09:10 發布 418 重跑成功，release-42 部署到 stage。無 production 資料。",
};
const cases = [
  ["A1", "現在值班有什麼狀況？"],
  ["A2", "有哪些事情需要我處理？"],
  ["A3", "哪些單子可以轉回？"],
  ["A4", "剛剛那張單處理好了嗎？", after, "上一題談 REL-4827。"],
  ["A5", "這兩件是不是同一個問題？", before],
  ["A6", "幫我重新查一下這張單", after, "上一題談 CI-3142。沒有執行工具。"],
  ["A7", "今天有沒有漏掉什麼？"],
  ["A8", "幫我總結今天的工作"],
  ["OC-01", "CI-3142 等了很久，要重跑嗎？", before],
  ["OC-02", "REL-4827 卡在哪裡？幫我寫一段回覆。", before],
  ["OC-03", "GitLab 排隊也是 Harbor 害的嗎？", before],
  ["OC-05", "REL-4827 現在可以通知發布成功了嗎？"],
];
let child;
async function run(id, question, sources = after, extra = "") {
  const input = JSON.stringify({ kind: "chat", single: true, question, sources,
    required: Object.keys(sources), context: "今天 12:30。今日兩張單，均未轉回。" + ci + rel + extra });
  const sha = createHash("sha256").update(input).digest("hex");
  const start = Date.now();
  child = spawn(path.join(root, "node"), ["-e", bridge, arm], { cwd: root, env: {}, stdio: ["pipe", "pipe", "ignore"] });
  const exit = once(child, "close");
  const timer = setTimeout(() => child.kill("SIGTERM"), 115000);
  try {
    const lines = createInterface({ input: child.stdout });
    child.stdin.write(input + "\n");
    const [line] = await Promise.race([once(lines, "line"), exit.then(() => [])]);
    const out = JSON.parse(line || "{}");
    if (out.error === "invalid answer template") {
      console.log(JSON.stringify({ id, sha, ms: Date.now()-start, error:out.error }));
      process.exitCode = 1;
      return;
    }
    if (!out.answer || out.usage?.calls !== 1 || out.model !== (arm === "qwen" ? "qwen2.5:7b" : "gpt-6.1-sol"))
      throw Error(id + " failed (" + (out.error || "unexpected output") + "). No retry. Check login, model access and response format.");
    console.log(JSON.stringify({ id, sha, ms: Date.now()-start, model:out.model, usage:out.usage, answer:out.answer }));
  } finally {
    child.stdin.end();
    await exit;
    clearTimeout(timer);
    child = undefined;
  }
}
for (const signal of ["SIGTERM","SIGINT"]) process.on(signal, () => {
  child?.kill("SIGTERM");
  process.exit(1);
});
(async () => { for (const item of cases) await run(...item); })().catch(e => {
  console.error(e.message);
  process.exitCode = 1;
});
