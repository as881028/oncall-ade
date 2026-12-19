// Compare both routes from each entry point on the same three simulated tickets, each in a fresh desktop.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const updated = Math.floor(Date.now() / 1000) - 900;
const ids = ["SEQ-103", "SEQ-101", "SEQ-102"];
const cases = Object.fromEntries(ids.map((id, i) => [id, {
  id, title:"建置工單 " + id, service:"build", env:"stage", team:"平台",
  assignee:"demo", severity:2, opened:updated - 300 + i, updated,
  update:{seq:i + 1, at:updated, events:["Assigned"]}, source_version:"version-" + id,
  sessions:{standard:{state:"done", turns:[{
    time:updated + 60, question:"首次唯讀查證", answer:"建置完成", evidence:["GitLab · 建置完成"],
  }]}},
  review:{revision:1}, prompt:{kind:"review", until:0, revision:1, severity:2, updated},
}]));

function run(scenario) {
  const priority = scenario.startsWith("work-sequence-priority");
  const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-work-sequence-"));
  const file = path.join(home, "investigations.sqlite");
  try {
    const seed = new DatabaseSync(file);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config:{ai:true, logs:true, auto:false, scenario, jira:"preview",
          skill:"oncall", onboarded:true, team:"平台", feedback:false},
        cases, model:{restored:true, update_seq:ids.length},
      }));
    } finally {
      seed.close();
    }
    const output = execFileSync(binary, [], {
      timeout:45000, encoding:"utf8",
      env:{
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
        ADE_TEST_HOLD_CHAT:"1", // Enable the existing rendered-step counter on stdout.
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const clicks = Number(output.match(/ADE rendered (\d+)/)?.[1]);
    assert.ok(clicks > 0, "Missing desktop click measurement");
    const db = new DatabaseSync(file, {readOnly:true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      assert.deepEqual(b.agent.messages.map(m => [m.title, m.topics]), priority
        ? [["優先建議", []]] : [["工作總覽", ids]]);
      if (priority) {
        const [message] = b.agent.messages;
        assert.equal(message.first_task, true);
        assert.equal(message.page, undefined);
        assert.doesNotMatch(JSON.stringify(message), /SEQ-\d+/);
      }
      assert.equal(b.model.update_seq, ids.length);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), ids.slice().sort());
      assert.doesNotMatch(JSON.stringify([b, rows]), /保留在一般對話的問題|尚未確認的覆核筆記/);
      const outcome = rows.map(c => {
        assert.deepEqual(Object.keys(c.sessions), ["standard"]);
        assert.equal(c.sessions.standard.state, "done");
        assert.equal(c.sessions.standard.generation, 0);
        assert.deepEqual(c.sessions.standard.turns, cases[c.id].sessions.standard.turns);
        assert.deepEqual(c.update, cases[c.id].update);
        assert.equal(c.review.note, "確認建置已恢復 " + c.id);
        assert.ok(c.review.draft.includes(c.review.note));
        assert.equal(c.prompt.kind, "follow_up");
        assert.equal(c.prompt.until, c.contact.next);
        assert.equal(c.contact.next - c.contact.at, 60 * 60);
        return [c.id, c.review.note, c.review.revision, c.review.draft, c.prompt.kind, c.contact.next - c.contact.at];
      });
      return {clicks, outcome};
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
  }
}

const baseline = run("work-sequence-baseline");
assert.equal(baseline.clicks, 12);
console.log("PASS original overview route,", baseline.clicks, "clicks including 3 reviews, 3 recorded replies and final return");
if (process.argv[3] !== "baseline") {
  const direct = run("work-sequence");
  assert.deepEqual(direct.outcome, baseline.outcome);
  assert.equal(direct.clicks, baseline.clicks - 2);
  console.log("PASS direct route,", direct.clicks, "clicks, same 3 reviews and follow-ups, preserved drafts, no dispatch or outbox");
  const priorityBaseline = run("work-sequence-priority-baseline");
  assert.deepEqual(priorityBaseline.outcome, baseline.outcome);
  assert.equal(priorityBaseline.clicks, 12);
  console.log("PASS priority route with returns,", priorityBaseline.clicks, "clicks from the open recommendation");
  const priorityDirect = run("work-sequence-priority");
  assert.deepEqual(priorityDirect.outcome, priorityBaseline.outcome);
  assert.equal(priorityDirect.clicks, priorityBaseline.clicks - 2);
  console.log("PASS direct priority route,", priorityDirect.clicks, "clicks, same 3 reviews and follow-ups, preserved drafts and unread updates, no dispatch or outbox");
}
