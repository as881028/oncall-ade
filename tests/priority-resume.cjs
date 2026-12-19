// Match the initial work, review and return-to-draft shortcut across both desktop routes.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const now = Math.floor(Date.now() / 1000), updated = now - 900;
const cases = {};
for (const [index, id] of ["RES-100", "RES-101", "RES-102", "RES-103"].entries()) {
  // The most urgent review was read. The edited draft is also unread, and
  // the last ticket becomes relevant only after a new local note is entered.
  const severity = 4 - index, approved = index === 2;
  cases[id] = {
    id, severity, title:"建置服務 " + id, service:"build", env:"stage", team:"平台",
    assignee:"demo", opened:updated - 300, updated, source_version:"version-" + id,
    sessions:{standard:{state:"done", turns:[{
      time:updated + 60, question:"首次唯讀查證", answer:"已恢復", evidence:["原始查證證據 " + id],
    }]}},
    update:index === 1 || index === 2 ? {seq:index, at:updated, events:["Assigned"]} : undefined,
    review:{revision:2, at:approved ? updated + 120 : 0, draft:approved ? "原始回覆建議" : ""},
    prompt:{kind:approved ? "draft" : "review", until:0, revision:2, severity, updated},
  };
}

function run(scenario) {
  const baseline = scenario.endsWith("-baseline");
  const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-priority-resume-"));
  const file = path.join(home, "investigations.sqlite");
  try {
    const seed = new DatabaseSync(file);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config:{ai:true, logs:true, auto:false, scenario, jira:"preview", skill:"oncall",
          onboarded:true, team:"平台", feedback:false},
        cases, model:{restored:true, update_seq:2},
      }));
    } finally {
      seed.close();
    }
    const output = execFileSync(binary, [], {
      timeout:45000, encoding:"utf8",
      env:{
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1", ADE_TEST_HOLD_CHAT:"1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const steps = Array.from(output.matchAll(/ADE rendered (\d+)/g), m => Number(m[1]));
    assert.equal(steps.length, baseline ? 3 : 4);
    const db = new DatabaseSync(file, {readOnly:true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      assert.doesNotMatch(JSON.stringify([b, rows]), /中斷前改寫的回覆|尚未送出的值班提問|只保留在視窗的筆記/);
      assert.deepEqual(b.agent.messages.map(m => m.title), [baseline ? "未完成編輯" : "優先建議", "優先建議"]);
      for (const m of b.agent.messages) {
        assert.equal(m.title === "優先建議" ? m.first_task : m.unfinished_edits, true);
        assert.deepEqual(m.topics, []);
        assert.deepEqual(m.evidence, []);
        assert.doesNotMatch(JSON.stringify(m), /RES-\d+|原始回覆建議|原始查證證據/);
      }
      assert.equal(b.model.update_seq, 2);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      for (const c of rows) {
        const original = cases[c.id];
        assert.deepEqual(c.update, original.update);
        assert.deepEqual(Object.keys(c.sessions), ["standard"]);
        assert.deepEqual(c.sessions.standard.turns, original.sessions.standard.turns);
        if (c.id === "RES-100") {
          assert.equal(c.review.note, "已核對建置恢復");
          assert.ok(c.review.draft.includes(c.review.note));
          assert.equal(c.review.revision, original.review.revision + 2);
          assert.ok(c.review.at >= now && c.review.at <= c.contact.at && c.contact.at <= Math.floor(Date.now() / 1000));
          assert.equal(c.contact.next - c.contact.at, 3600);
          assert.deepEqual(c.prompt, {...original.prompt, kind:"follow_up", revision:c.review.revision, until:c.contact.next});
        } else {
          assert.equal(c.contact, undefined);
          assert.equal(c.review.note, "");
          assert.equal(c.review.at, original.review.at);
          assert.equal(c.review.draft, original.review.draft);
          assert.deepEqual(c.prompt, original.prompt);
        }
      }
      return {steps, draft:rows[0].review.draft};
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
  }
}

const separate = run("priority-resume-baseline");
assert.deepEqual(separate.steps, [5, 3, 1]);
console.log("PASS separate views, clicks to collect, handle, resume", ...separate.steps);
const combined = run("priority-resume");
assert.deepEqual(combined.steps, [1, 3, 1, 2]);
assert.equal(combined.draft, separate.draft);
console.log("PASS return hint, clicks to collect, handle, resume", ...combined.steps.slice(0, 3),
  "menu fallback", combined.steps[3], "no duplicate, unread change, dispatch or outbox");
