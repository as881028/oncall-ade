// Isolate the platform from personal tools and credentials.
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process"),
  { DatabaseSync } = require("node:sqlite");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "ade-platform-"),
);
try {
  const result = execFileSync(
    process.argv[2] ||
      path.resolve(
        __dirname,
        "../apps/desktop/src-tauri/target/debug/oncall-ade",
      ),
    [],
    {
      timeout: 240000,
      encoding: "utf8",
      env: {
        ...process.env,
        ADE_TEST_HOME: dir,
        ADE_PROFILE: undefined,
        HOME: dir,
        ADE_KUMA_PORT: undefined,
        ADE_WORKSPACE_SOURCES: undefined,
        ADE_PLATFORM_TEST: "1",
        ADE_PREVIEW_TEST: "1",
        ADE_EMPTY_WORKSPACE: undefined,
        ADE_OC_ROOTS: undefined,
        ADE_SOURCE_LAB: undefined,
      },
    },
  );
  assert.ok(result.includes(process.env.ADE_TEST_VISIBLE === "1" ? "ADE smoke passed (visible)" : "ADE smoke passed (hidden)"));
  assert.ok(!fs.existsSync(path.join(dir, ".local/share/oncall-ade/runtime")));
  const db = new DatabaseSync(path.join(dir, "investigations.sqlite"), {
    readOnly: true,
  });
  const b = JSON.parse(db.prepare("select data from workspace").get().data);
  const cases = db
    .prepare("select body from cases")
    .all()
    .map((r) => JSON.parse(r.body));
  assert.equal(cases.length, 3);
  for (const c of cases) {
    const s = c.sessions.standard;
    assert.equal(s.runtime, "平台 · 來源摘要");
    assert.equal(s.model, "");
    assert.equal(s.state, "done");
    const turn = s.turns[0];
    assert.match(turn.answer, /^來源摘要（未使用模型）/);
    assert.ok(turn.answer.includes(turn.evidence.join("\n")));
    if (!c.alert) assert.ok(s.draft.trim());
    else assert.equal(s.draft, "");
    const evidence = s.turns[0].evidence.join(" ");
    if (c.id === "CI-3142") {
      assert.match(evidence, /GitLab/);
      assert.doesNotMatch(evidence, /DevVM|Harbor/);
    } else {
      assert.match(evidence, /Harbor.*403/);
      assert.doesNotMatch(evidence, /GitLab|DevVM/);
    }
  }
  assert.deepEqual(b.agent.messages.map(m => m.title), ["工作總覽", "異動摘要", "每日總結", "追蹤排程", "追蹤排程", "本機 SOP", "本機 SOP", "平台 · 案件查證", "異動摘要"]);
  assert.deepEqual(b.agent.messages.filter(m => m.title === "追蹤排程").map(m => m.question),
    ["追蹤 CI-3142 每 7 分鐘 共 29 分鐘", "停止追蹤 CI-3142"]);
  const digest = b.agent.messages[1];
  assert.deepEqual(digest.topics.slice().sort(), ["CI-3142","HARBOR-403","REL-4827"]);
  assert.ok(digest.through > 0 && digest.text.includes("待人工覆核"));
  assert.ok(cases.every(c => !c.update));
  assert.equal(b.model.cloud_chat, false);
  assert.deepEqual(b.model.follows, {});
  assert.equal(b.model.queued.length, 0);
  assert.equal(b.model.question, "");
  const [manual, more, reply, changes] = b.agent.messages.slice(-4);
  assert.deepEqual(changes.topics.slice().sort(), ["HARBOR-403","REL-4827"]);
  assert.match(changes.text, /證據異動/);
  assert.match(changes.text, /告警解除/);
  assert.ok(manual.sop && more.sop && !reply.sop);
  assert.match(manual.text, /SOP-STAGE-7/);
  assert.deepEqual(manual.topics, []);
  assert.match(manual.evidence.join(" "), /sop.read · SOP-STAGE-7/);
  assert.match(more.text, /沒有收錄其他手冊/);
  assert.match(reply.text, /^來源摘要（未使用模型）/);
  assert.match(reply.text, /403/);
  assert.equal(reply.question, "不用查 SOP，REL-4827 的 Harbor 回傳哪一個 HTTP 狀態碼？");
  assert.deepEqual(reply.topics, ["REL-4827"]);
  assert.match(reply.evidence.join(" "), /403/);
  assert.equal(db.prepare("select count(*) n from outbox").get().n, 0);
  db.close();
  console.log(
    "PASS standalone platform, desktop case links, return to unread review and back, scoped evidence, drafts, inline tracking (7/29) and follow-up",
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
