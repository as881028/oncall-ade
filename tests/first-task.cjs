// A recommendation is recomputed from active work, independent of read receipts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-first-task-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 600;
  const cases = {};
  function add(id, severity, fields = {}) {
    cases[id] = {
      id, title:"建置服務 " + id, service:"build", env:"stage", team:"平台",
      assignee:"demo", severity, opened:updated - 300, updated,
      sessions:{standard:{state:"done", turns:[{
        time:updated + 120, question:"首次唯讀查證", answer:"建置完成", evidence:["原始查證證據 " + id],
      }]}},
      review:{revision:2}, ...fields,
    };
  }
  // An existing review was already read. A missing prompt would cause the
  // startup reconciliation to issue a *new* review invitation.
  add("TOP-100", 3, {prompt:{kind:"review", revision:2, updated, severity:3, until:0}});
  add("TOP-101", 2, {changed:true, updated:now, update:{seq:1, at:now, events:["Edited"]}});
  const incident = {symptom:"build", owner:"TOP-103"};
  add("TOP-102", 4, {signal:{...incident,origin:"Jira"},
    prompt:{kind:"review", revision:2, updated, severity:4, until:now + 1800}});
  add("TOP-103", 4, {closed:true, alert:true, signal:{...incident,origin:"Uptime Kuma"}});
  add("TOP-104", 4, {contact:{at:now - 60, next:now + 3600},
    review:{revision:2, at:now - 120, draft:"未送出的草稿"}});
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:"first-task", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, unified:true, model:{restored:true, update_seq:1},
    }));
  } finally {
    seed.close();
  }

  let saved;
  for (const restarted of [false, true]) {
    const output = execFileSync(binary, [], {
      timeout:45000, encoding:"utf8",
      env:{
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file);
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      for (const c of rows) {
        assert.equal(c.assignee, restarted && c.id === "TOP-100" ? "other" : "demo");
        assert.deepEqual(c.sessions.standard.turns, cases[c.id].sessions.standard.turns);
        assert.deepEqual(c.update, cases[c.id].update);
      }
      assert.equal(rows[0].prompt?.until, restarted ? undefined : 0);
      assert.equal(rows[1].prompt.kind, "retry");
      assert.ok(rows[1].prompt.until >= now + 600 && rows[1].prompt.until <= Math.floor(Date.now() / 1000) + 600);
      const {until} = rows[2].prompt;
      assert.ok(until >= now + 600 && until <= Math.floor(Date.now() / 1000) + 600);
      assert.deepEqual(rows[2].prompt, {...cases["TOP-102"].prompt, until});
      assert.deepEqual(rows[4].contact, cases["TOP-104"].contact);
      const messages = b.agent.messages;
      assert.equal(messages.length, 5);
      assert.deepEqual(messages[0].page, ["open", 0]);
      assert.deepEqual(messages[0].topics, ["TOP-100", "TOP-101", "TOP-102", "TOP-104"]);
      assert.equal(messages[2].case_status, true);
      assert.deepEqual(messages[2].topics, ["TOP-101"]);
      for (const m of [messages[1], messages[3], messages[4]]) {
        assert.equal(m.title, "優先建議");
        assert.equal(m.first_task, true);
        assert.equal(m.page, undefined);
        assert.deepEqual(m.topics, []);
        assert.deepEqual(m.evidence, []);
        assert.doesNotMatch(JSON.stringify(m), /TOP-\d+|嚴重度較高|建置服務|原始查證證據|未送出的草稿/);
      }
      saved ??= messages;
      assert.deepEqual(messages, saved);
      assert.doesNotMatch(JSON.stringify([b, rows]), /優先建議未送出的問題|原工單尚未送出的覆核筆記/);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(b.model.update_seq, 1);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      if (!restarted) db.exec("UPDATE cases SET body=json_set(body,'$.assignee','other') WHERE id='TOP-100'");
    } finally {
      db.close();
    }
  }
  console.log("PASS priority refresh, numbered overview, urgent linked review during edit, manual continuation, preserved focus, selection and draft, defer, empty, restart and reassignment without dispatch, unread changes or outbox");
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}
