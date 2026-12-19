// Compare the task bar and direct route in independent copies of the same workspace.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const now = Math.floor(Date.now() / 1000), updated = now - 900;
const cases = {};
for (const [index, id] of ["RPL-100", "RPL-101", "RPL-102", "RPL-103"].entries()) {
  const severity = 4 - index, alert = id === "RPL-103", approved = !alert && index > 0;
  cases[id] = {
    id, severity, alert, closed:alert, title:"服務工單 " + id,
    service:"build", env:"stage", team:"平台", assignee:"demo", opened:updated - 300, updated,
    signal:index ? {symptom:"build", owner:"RPL-103", origin:alert ? "Uptime Kuma" : "Jira"} : undefined,
    sessions:{standard:{state:"done", turns:[{
      time:updated + 100, question:"首次唯讀查證", answer:"已恢復", evidence:["原始證據 " + id],
    }]}},
    update:alert ? undefined : {seq:index + 1, at:updated, events:["Assigned"]},
    source_version:"version-" + id,
    review:{revision:2, at:approved ? updated + 180 : 0, draft:approved ? "原始建議 " + id : ""},
    prompt:alert ? undefined : {kind:approved ? "draft" : "review", revision:2, severity, updated, until:0},
  };
}

function run(scenario) {
  const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-resume-reply-"));
  const file = path.join(home, "investigations.sqlite");
  try {
    const seed = new DatabaseSync(file);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config:{ai:true, logs:true, auto:false, scenario, jira:"preview",
          skill:"oncall", onboarded:true, team:"平台", feedback:false},
        cases, unified:true, model:{restored:true, update_seq:3},
      }));
    } finally {
      seed.close();
    }
    let clicks, recorded;
    for (const restart of [false, true]) {
      const output = execFileSync(binary, [], {
        timeout:45000, encoding:"utf8",
        env:{
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
          HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1", ADE_TEST_HOLD_CHAT:"1",
        },
      });
      assert.match(output, /ADE smoke passed \(hidden\)/);
      const step = Number(output.match(/ADE rendered (\d+)/)?.[1]);
      if (restart) assert.equal(step, 0, "Missing restart verification");
      else clicks = step;
      const db = new DatabaseSync(file, {readOnly:true});
      try {
        const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
        const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
        assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
        assert.doesNotMatch(JSON.stringify([b, rows]), /未送出的改寫內容|保留的覆核筆記|一般追問未送出/);
        for (const c of rows) {
          const original = cases[c.id];
          assert.deepEqual(c.update, original.update);
          assert.deepEqual(c.sessions.standard.turns, original.sessions.standard.turns);
          if (c.closed) continue;
          assert.equal(c.review.draft, original.review.draft);
          assert.equal(c.review.at, original.review.at);
          if (c.id === "RPL-102") {
            recorded ??= c.contact;
            assert.deepEqual(c.contact, recorded);
            assert.ok(recorded.at >= now && recorded.at <= Math.floor(Date.now() / 1000));
            assert.equal(recorded.next, recorded.at + 25 * 60);
            assert.equal(c.review.revision, original.review.revision + 1);
            assert.deepEqual(c.prompt, {...original.prompt, kind:"follow_up", revision:c.review.revision, until:recorded.next});
          } else {
            assert.equal(c.contact, undefined);
            assert.equal(c.review.revision, original.review.revision);
            assert.deepEqual(c.prompt, original.prompt);
          }
        }
        assert.equal(b.model.update_seq, 3);
        assert.equal(b.model.generation, 0);
        assert.equal(b.model.question, "");
        assert.deepEqual(b.model.queued, []);
        assert.deepEqual(b.agent.messages, []);
        assert.deepEqual(b.pending, []);
        assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      } finally {
        db.close();
      }
    }
    return clicks;
  } finally {
    fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
  }
}

const previous = run("resume-reply-baseline");
assert.equal(previous, 2);
console.log("PASS collapsed task bar,", previous, "clicks back to the edited reply");
const direct = run("resume-reply");
assert.equal(direct, 1);
console.log("PASS edited reply shortcut,", direct, "click, distinct linked drafts, original and blank edits, one follow-up, review note, restart, no unread changes, dispatch or outbox");
