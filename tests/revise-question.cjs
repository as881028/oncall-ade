// Exercise failed desktop questions with the offline OpenCode denial.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-revise-"));
try {
  const file = path.join(dir, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const ids = ["REV-101", "REV-102"];
  const cases = Object.fromEntries(ids.map((id, i) => [id, {
    id, title: `工單 ${id}`, service: "GitLab", env: "stage", team: "平台",
    assignee: "demo", opened: now - 120 + i, updated: now - 120 + i,
  }]));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {
        ai: true, logs: true, auto: false, scenario: "revise-question", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false,
      },
      cases, model: { restored: true },
    }));
  } finally {
    seed.close();
  }

  const result = execFileSync(
    process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"),
    [],
    {
      timeout: 45000,
      encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: dir, ADE_TEST_HOME: dir, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    },
  );
  assert.match(result, /ADE smoke passed \(hidden\)/);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
    const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(row => JSON.parse(row.body));
    assert.deepEqual(rows.map(c => c.id), ids);
    for (const c of rows) assert.deepEqual(c.sessions, {});
    const messages = b.agent.messages;
    assert.deepEqual(messages.map(m => m.question), [
      "REV-101 目前進度？", "REV-101 查證有哪些缺口？", "重查 REV-101", "REV-101 工作總覽",
    ]);
    for (const [i, m] of messages.entries()) {
      assert.deepEqual(m.sent.cases, ["REV-101"]);
      assert.match(m.text, /OpenCode 未取得本輪可核對的工具證據/);
      if (i < 2) assert.equal(m.retry, undefined);
      else {
        assert.equal(m.retry.scope, i === 2 ? null : "REV-101");
        assert.equal(m.retry.prefixed, i === 3);
        assert.equal(m.retry.company, false);
      }
    }
    assert.equal(b.model.generation, 0);
    assert.equal(b.model.question, "");
    assert.equal(b.model.subscription, false);
    assert.deepEqual(b.model.queued, []);
    assert.doesNotMatch(JSON.stringify([b, rows]), /原本的一般草稿|原本的單案草稿|改問 REV-102/);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    assert.equal(fs.existsSync(path.join(dir, ".local/share/oncall-ade/runtime")), false);
    console.log("PASS failed question revisions, explicit sends, separate drafts, rejected case change, no command execution or outbox");
  } finally {
    db.close();
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
