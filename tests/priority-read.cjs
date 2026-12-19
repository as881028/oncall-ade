// Start both routes with three unread reviews under one recovered alert.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const updated = Math.floor(Date.now() / 1000) - 900;
const fixtures = {};
for (const [i, event] of ["Assigned", "Edited", "Evidence", null].entries()) {
  const id = "PRD-" + (100 + i), alert = !event, severity = 4 - i;
  fixtures[id] = {
    id, alert, closed:alert, severity, title:"建置服務 " + id, service:"build",
    env:"stage", team:"平台", assignee:"demo", opened:updated - 300, updated,
    signal:{owner:"PRD-103", symptom:"build", origin:alert ? "Uptime Kuma" : "Jira"},
    sessions:{standard:{state:"done", turns:[{
      time:updated + 100, question:"首次唯讀查證", answer:"已恢復", evidence:["原始查證 " + id],
    }]}},
    update:alert ? undefined : {seq:i+1, at:updated+i, events:[event]},
    review:{revision:2},
    prompt:alert ? undefined : {kind:"review", revision:2, severity, updated, until:0},
  };
}

function run(scenario) {
  const baseline = scenario.endsWith("-baseline");
  const expires = scenario.includes("-expiry");
  const cases = structuredClone(fixtures);
  if (expires) cases["PRD-100"].prompt.until = Math.floor(Date.now() / 1000) + 18;
  const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-priority-read-"));
  try {
    const file = path.join(home, "investigations.sqlite");
    const seed = new DatabaseSync(file);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config:{ai:true, logs:true, auto:false, scenario, jira:"preview", skill:"oncall",
          onboarded:true, team:"平台", feedback:false},
        cases, unified:true, model:{restored:true, update_seq:3},
      }));
    } finally {
      seed.close();
    }
    let saved;
    for (const restart of [false, true]) {
      const output = execFileSync(binary, [], {
        timeout:expires ? 65000 : 45000, encoding:"utf8",
        env:{
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
          HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
          ADE_TEST_HOLD_CHAT:"1", // Emit measured steps from the isolated desktop.
        },
      });
      assert.match(output, /ADE smoke passed \(hidden\)/);
      const steps = Array.from(output.matchAll(/ADE rendered (\d+)/g), m => Number(m[1]));
      assert.deepEqual(steps, restart || expires ? [] : [1, baseline ? 3 : 1, 1]);
      const db = new DatabaseSync(file, {readOnly:true});
      try {
        const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
        const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
        assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
        assert.doesNotMatch(JSON.stringify([b, rows]), /只留在輸入框的問題|未確認筆記/);
        for (const c of rows) {
          const before = cases[c.id];
          // The second, related-row check is outside the measured route.
          const read = c.id === "PRD-100" || (!baseline && !expires && c.id === "PRD-101");
          assert.deepEqual(c.update, read ? undefined : before.update);
          assert.deepEqual(c.prompt, expires && c.id === "PRD-100" ? {...before.prompt, until:0} : before.prompt);
          assert.equal(c.review.revision, before.review.revision);
          assert.equal(c.review.at, 0);
          assert.equal(c.review.note, "");
          assert.deepEqual(Object.keys(c.sessions), ["standard"]);
          assert.deepEqual(c.sessions.standard.turns, before.sessions.standard.turns);
        }
        const messages = b.agent.messages;
        assert.equal(messages.length, 1);
        assert.equal(messages[0].first_task, true);
        assert.deepEqual(messages[0].topics, []);
        assert.doesNotMatch(JSON.stringify(messages), /PRD-\d+|原始查證/);
        assert.equal(b.model.update_seq, expires ? 4 : 3);
        if (expires) assert.deepEqual(b.notices.filter(n => n.startsWith("提醒到期")), ["提醒到期 · PRD-100"]);
        assert.equal(b.model.generation, 0);
        assert.equal(b.model.question, "");
        assert.deepEqual(b.model.queued, []);
        assert.deepEqual(b.pending, []);
        assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
        saved ??= {messages, rows, steps};
        assert.deepEqual({messages, rows}, {messages:saved.messages, rows:saved.rows});
      } finally {
        db.close();
      }
    }
    console.log("PASS", scenario, expires ? "new reminder requires explicit refresh" : "clicks to open, acknowledge, return", ...saved.steps,
      "untouched sibling, reviews and restart, no dispatch or outbox");
  } finally {
    fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
  }
}

run("priority-read-baseline");
run("priority-read");
if (process.env.ADE_REMINDER_CLOCK === "1") {
  run("priority-read-expiry");
  run("priority-read-expiry-after-read");
}
