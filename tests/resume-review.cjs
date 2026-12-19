// Run the original task bar and the review shortcut on independent copies of the same workspace.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const now = Math.floor(Date.now() / 1000), updated = now - 600;
const cases = {};
for (const [index, id] of ["RV-100", "RV-101", "RV-102", "RV-103"].entries()) {
  const severity = 4 - index, alert = id === "RV-103";
  cases[id] = {
    id, severity, alert, closed:alert, title:"服務工單 " + id,
    service:"build", env:"stage", team:"平台", assignee:"demo", opened:updated - 300, updated,
    signal:id === "RV-100" ? undefined : {symptom:"build", owner:"RV-103", origin:alert ? "Uptime Kuma" : "Jira"},
    sessions:{standard:{state:"done", turns:[{
      time:updated + 100, question:"首次唯讀查證", answer:"已恢復", evidence:["原始證據 " + id],
    }]}},
    update:alert ? undefined : {seq:index + 1, at:updated, events:["Assigned"]},
    review:{revision:2},
    prompt:alert ? undefined : {kind:"review", revision:2, severity, updated, until:id === "RV-102" ? 0 : now + 1800},
  };
}

function run(scenario) {
  const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-resume-review-"));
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
    let clicks;
    for (const restarted of [false, true]) {
      const output = execFileSync(binary, [], {
        timeout:45000, encoding:"utf8",
        env:{
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
          HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1", ADE_TEST_HOLD_CHAT:"1",
        },
      });
      assert.match(output, /ADE smoke passed \(hidden\)/);
      const step = Number(output.match(/ADE rendered (\d+)/)?.[1]);
      if (restarted) assert.equal(step, 0, "Missing restart verification");
      else clicks = step;
      const db = new DatabaseSync(file, {readOnly:true});
      try {
        const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
        const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
        assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
        assert.doesNotMatch(JSON.stringify([b, rows]), /保留的一般提問|原案覆核內容|第二張急件覆核內容|轉回草稿另行編輯/);
        for (const c of rows) {
          assert.deepEqual(c.update, cases[c.id].update);
          assert.deepEqual(c.sessions.standard.turns, cases[c.id].sessions.standard.turns);
          if (c.closed) continue;
          assert.equal(c.prompt.until, 0);
          if (c.id === "RV-101") {
            assert.equal(c.prompt.kind, "draft");
            assert.equal(c.review.note, "第一張急件覆核內容已核對");
            assert.ok(c.review.draft.includes(c.review.note));
          } else {
            assert.equal(c.prompt.kind, "review");
            assert.equal(c.review.at, 0);
            assert.equal(c.review.note, "");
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

const previous = run("resume-review-baseline");
assert.equal(previous, 2);
console.log("PASS task bar after two urgent interruptions,", previous, "clicks back to the linked review");
const direct = run("resume-review");
assert.equal(direct, 1);
console.log("PASS review shortcut,", direct, "click, correct sibling, distinct notes, cleared and confirmed entries removed, draft, restart, no unread changes, dispatch or outbox");
