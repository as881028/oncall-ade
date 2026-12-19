// Runs real inference. No remote credentials, network model, or recorded model responses.
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process"),
  { DatabaseSync } = require("node:sqlite");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "ade-model-"),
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
        ADE_TEST_VISIBLE: undefined,
        ADE_MODEL_TEST: "1",
        ADE_PREVIEW_TEST: "1",
        ADE_EMPTY_WORKSPACE: undefined,
        ADE_OC_ROOTS: undefined,
        ADE_SOURCE_LAB: undefined,
      },
    },
  );
  assert.match(result, /ADE smoke passed \(hidden\)/);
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
    assert.equal(s.runtime, "OpenCode 1.3.0");
    assert.equal(s.model, "Qwen 2.5 7B");
    assert.equal(s.state, "done");
    const turn = s.turns[0];
    assert.match(turn.answer, /^現況：.+\n依據：.+\n影響：.+\n下一步：.+$/);
    assert.equal(turn.answer.split("\n")[1], "依據：" + turn.evidence.join(" "));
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
  assert.deepEqual(b.agent.messages.map(m => m.title), ["工作總覽", "每日總結", "追蹤排程", "追蹤排程", "本機 SOP", "本機 SOP", "OpenCode · 案件查證"]);
  assert.equal(b.model.cloud_chat, false);
  assert.deepEqual(b.model.follows, {});
  assert.equal(b.model.queued.length, 0);
  assert.equal(b.model.question, "");
  const [manual, more, reply] = b.agent.messages.slice(-3);
  assert.ok(manual.sop && more.sop && !reply.sop);
  assert.match(manual.text, /SOP-STAGE-7/);
  assert.deepEqual(manual.topics, []);
  assert.match(manual.evidence.join(" "), /sop.read · SOP-STAGE-7/);
  assert.match(more.text, /沒有收錄其他手冊/);
  assert.match(reply.text, /^回答：.+\n依據：.+\n下一步：.+$/);
  assert.match(reply.text, /403/);
  assert.ok(reply.topics.includes("REL-4827"));
  assert.match(reply.evidence.join(" "), /403/);
  assert.equal(db.prepare("select count(*) n from outbox").get().n, 0);
  db.close();
  console.log(
    "PASS OpenCode 1.3.0 + local Qwen 2.5 7B, desktop case links, scoped evidence, drafts and follow-up",
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
