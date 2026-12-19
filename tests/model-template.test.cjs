const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Run the embedded bridge with synthetic OpenCode responses, without starting servers.
const bridge = fs.readFileSync(require.resolve("../apps/desktop/src-tauri/src/model.cjs"), "utf8");
function fixture(...responses) {
  return simulate({ kind: "chat", required: ["GitLab"], sources: { GitLab: "42" }, question: "排隊多少？" }, ...responses);
}
function simulate(job, ...responses) {
  const oc = async (route) => {
    if (route === "session") return { id: "ses_test" };
    assert.ok(responses.length, "unexpected retry");
    const text = responses.shift();
    return {
      info: { modelID: "test", sessionID: "ses_test", finish: "stop" },
      parts: [{ type: "text", text }],
    };
  };
  const run = vm.runInNewContext(
    bridge.slice(bridge.indexOf("async function run(job)"), bridge.indexOf("(async () => {\n  const input")) + "\nrun",
    { oc, model: "test" },
  );
  return run(job);
}
test("blank answer retries once", async () => {
  const valid = JSON.stringify({ 回答: "42 件", 依據: "GitLab", 下一步: "確認容量" });
  const r = await fixture("GitLab", "  ", valid);
  assert.match(r.answer, /^回答：42 件/);
  await assert.rejects(fixture("GitLab", "", ""), /invalid answer template/);
});

test("403 does not prove a configuration failure", async () => {
  const job = { kind: "ticket", required: ["Harbor"], sources: { Harbor: "讀取遭拒，HTTP 403" }, question: "哪裡失敗？" };
  const good = { 現況: "Harbor 讀取遭拒", 影響: "尚未部署", 下一步: "核對讀取權限", 回覆: "Harbor 讀取回傳 HTTP 403，請核對權限。" };
  const bad = JSON.stringify({ ...good, 回覆: "Harbor 設定失敗，HTTP 403" });
  const result = await simulate(job, "Harbor", bad, JSON.stringify(good));
  assert.equal(result.draft, good.回覆);
  await assert.rejects(simulate(job, "Harbor", bad, bad), /unsupported cause/);
});

test("queue with no free runners prioritizes capacity and offline checks", async () => {
  const job = { kind: "chat", required: ["GitLab"], sources: { GitLab: "排隊 7 件，可用 0 台，離線 2 台。" }, question: "要重跑嗎？" };
  const generic = JSON.stringify({ 回答: "建置仍在排隊。", 依據: "GitLab", 下一步: "確認 GitLab 設定及 Runner 狀態。" });
  const r = await simulate(job, "GitLab", generic);
  assert.match(r.answer, /下一步：.*容量.*離線原因/);
  assert.match(r.answer, /暫不建議重跑/);
  job.sources.GitLab = "排隊 7 件，可用 1 台，離線 2 台。";
  const available = await simulate(job, "GitLab", generic);
  assert.match(available.answer, /下一步：確認 GitLab 設定及 Runner 狀態。/);
});
