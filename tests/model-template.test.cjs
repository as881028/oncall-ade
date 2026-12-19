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

test("synthetic samples never replace model recommendations or drafts", async () => {
  for (const [name, sample] of [["GitLab", "排隊 7 件，可用 0 台，離線 2 台。"], ["Harbor", "HTTP 403"]]) {
    const job = { kind: "ticket", required: [name], sources: { [name]: sample }, question: "要重跑嗎？" };
    const values = { 現況: "待查", 影響: "待查", 下一步: "請值班人員確認", 回覆: "尚無結論" };
    const result = await simulate(job, name, JSON.stringify(values));
    assert.equal(result.draft, values.回覆);
    assert.equal(result.answer, `現況：待查\n依據：${name} · ${sample}\n影響：待查\n下一步：請值班人員確認`);
    const chat = await simulate({ ...job, kind: "chat" }, name, JSON.stringify({ 回答: "待查", 依據: name, 下一步: "請確認" }));
    assert.equal(chat.answer, `回答：待查\n依據：${name}\n下一步：請確認`);
  }
});
