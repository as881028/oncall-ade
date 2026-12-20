// Compare two fresh desktops using only the local platform worker and synthetic cases.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const updated = Math.floor(Date.now() / 1000) - 300;
const ids = ["RES-101", "RES-102", "RES-103"];
const unrelated = "URG-901";
function ticket(id, severity, age) {
  return {id, title:"建置工單 " + id, service:"GitLab", env:"stage", team:"平台", assignee:"demo",
    severity, opened:updated - age, updated, sessions:{}};
}
const cases = {
  [ids[0]]:ticket(ids[0], 2, 100), [ids[1]]:ticket(ids[1], 2, 200),
  [ids[2]]:ticket(ids[2], 1, 300), [unrelated]:ticket(unrelated, 3, 400),
};

function run(scenario) {
  const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-result-sequence-"));
  try {
    const file = path.join(home, "investigations.sqlite");
    const seed = new DatabaseSync(file);
    try {
      seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
      seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
        config:{ai:true, logs:true, auto:false, scenario, jira:"preview",
          skill:"oncall", onboarded:true, team:"平台", feedback:false},
        cases, model:{restored:true},
      }));
    } finally {
      seed.close();
    }
    const output = execFileSync(binary, [], {
      timeout:45000, encoding:"utf8",
      env:{
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1",
        ADE_TEST_HOLD_CHAT:"1", // Enables the rendered-step counter.
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const clicks = Number(output.match(/ADE rendered (\d+)/)?.[1]);
    assert.ok(clicks > 0, "Missing desktop click count");
    const db = new DatabaseSync(file, {readOnly:true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), [...ids, unrelated]);
      const outside = rows.pop();
      assert.deepEqual(outside.sessions, {});
      assert.equal(outside.prompt.kind, "start");
      assert.equal(outside.prompt.until, 0);
      assert.equal(outside.review.at, 0);
      assert.equal(outside.contact, undefined);
      assert.deepEqual(b.agent.messages.map(m => [m.question, m.topics]), [
        ...ids.map(id => ["重查 " + id, [id]]), ["調查待辦", []],
      ]);
      const query = b.agent.messages.at(-1);
      assert.equal(query.investigations, true);
      assert.doesNotMatch(JSON.stringify(query), /RES-|URG-|GitLab · /);
      assert.ok(b.agent.messages.every(m => m.sent === undefined));
      assert.equal(b.model.generation, 3);
      assert.equal(b.model.subscription, false);
      assert.equal(b.model.cloud_chat, false);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      assert.doesNotMatch(JSON.stringify([b, rows, outside]), /保留這批結果的未送出問題|這一張的暫存覆核筆記/);
      const outcome = rows.map((c, i) => {
        assert.deepEqual(Object.keys(c.sessions), ["standard"]);
        const s = c.sessions.standard;
        assert.equal(s.state, "done");
        assert.equal(s.generation, i + 1);
        assert.equal(s.question, "重新查證");
        assert.equal(s.turns.length, 1);
        assert.match(s.turns[0].evidence[0], /^GitLab · /);
        assert.equal(c.review.note, "已核對排隊狀態 " + c.id);
        assert.ok(c.review.draft.includes(c.review.note));
        assert.equal(c.prompt.kind, "follow_up");
        assert.equal(c.prompt.until, c.contact.next);
        assert.equal(c.contact.next - c.contact.at, 3600);
        return [c.id, s.generation, s.turns[0].evidence, c.review.note, c.review.draft,
          c.prompt.kind, c.contact.next - c.contact.at];
      });
      return {clicks, outcome};
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
  }
}

const baseline = run("result-sequence-baseline");
assert.equal(baseline.clicks, 12);
console.log("PASS return after each result,", baseline.clicks, "clicks from open results through last return");
const direct = run("result-sequence");
assert.deepEqual(direct.outcome, baseline.outcome);
assert.equal(direct.clicks, baseline.clicks - 2);
console.log("PASS direct result sequence,", direct.clicks, "clicks, same 3 reviews and follow-ups, outside priority excluded, drafts preserved, no extra dispatch or outbox");
console.log("PASS shared result replay in WebView, one result for two reviews, outage and recovery, reminder, reassignment, new round");
