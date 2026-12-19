// Start twice with an isolated workspace. Only an explicit recording may create a follow-up.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-return-list-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 900;
  const cases = {};
  for (const [index, kind] of ["ready", "check", "later", "waiting", "review"].entries()) {
    const id = "RTN-" + (101 + index);
    const approved = kind !== "review", waiting = kind === "waiting";
    const revision = approved ? 2 : 1;
    const until = waiting ? now + 1800 : kind === "later" ? now + 600 : 0;
    cases[id] = {
      id, title: "建置工單 " + id, service: "build", env: "stage", team: "平台",
      assignee: "demo", severity: 2, opened: updated - 300, updated,
      update: {seq: index + 1, at: updated, events: ["Assigned"]},
      source_version: "version-" + id, reply_base: kind === "check" ? "original-" + id : undefined,
      sessions: {standard: {state: "done", turns: [{
        time: now - 840, question: "首次唯讀查證", answer: "建置完成", evidence: ["GitLab · 建置完成"],
      }]}},
      review: {at: approved ? now - 720 : 0, revision, draft: approved ? "覆核草稿 " + id : ""},
      prompt: {kind: waiting ? "follow_up" : approved ? "draft" : "review", until, revision, severity: 2, updated},
      contact: waiting ? {at: now - 500, next: until} : undefined,
    };
  }
  // Keep the reviewed draft outside the initial 40 displayed conversation rows.
  const later = cases["RTN-105"].sessions.standard.turns;
  for (let i = 0; i < 44; i++)
    later.push({...later[0], time: now - 830 + i, question: "重新查證"});
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {ai: true, logs: true, auto: false, scenario: "return-list", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false},
      cases, model: {restored: true, update_seq: 5}, agent: {recent: ["RTN-104"]},
    }));
  } finally {
    seed.close();
  }
  let recorded;
  for (let run = 0; run < 2; run++) {
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
      timeout: 45000, encoding: "utf8",
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: home, ADE_TEST_HOME: home, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
      },
    });
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file, {readOnly: true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      for (const c of rows) {
        const seedCase = cases[c.id];
        assert.deepEqual(c.update, seedCase.update);
        assert.equal(c.sessions.standard.turns.length, seedCase.sessions.standard.turns.length);
        assert.equal(c.review.draft, seedCase.review.draft);
        assert.equal(c.review.at, seedCase.review.at);
        assert.equal(c.reply_base, seedCase.reply_base);
        assert.equal(c.source_version, seedCase.source_version);
        if (c.id === "RTN-102") {
          recorded ??= c.contact;
          assert.ok(recorded.at >= now && recorded.at <= Math.floor(Date.now() / 1000));
          assert.equal(recorded.next, recorded.at + 15 * 60);
          assert.deepEqual(c.contact, recorded);
          assert.equal(c.review.revision, seedCase.review.revision + 1);
          assert.deepEqual(c.prompt, {...seedCase.prompt, kind: "follow_up", until: recorded.next,
            revision: c.review.revision});
        } else {
          assert.deepEqual(c.contact, seedCase.contact);
          assert.equal(c.review.revision, seedCase.review.revision);
          assert.deepEqual(c.prompt, seedCase.prompt);
        }
      }
      assert.deepEqual(b.agent.messages.map(m => m.question),
        run ? ["哪些單可以轉回", "轉回清單"] : ["哪些單可以轉回"]);
      for (const message of b.agent.messages) {
        assert.equal(message.return_view, true);
        assert.deepEqual(message.topics, []);
        assert.doesNotMatch(JSON.stringify(message), /RTN-|覆核草稿/);
      }
      assert.deepEqual(b.agent.recent, run ? [] : ["RTN-104"]);
      if (run) assert.equal(b.model.reset_at, b.agent.serial);
      assert.equal(b.model.update_seq, 5);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.doesNotMatch(JSON.stringify([b, rows]), /轉回清單未送出的問題|未送出的轉回編輯/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    } finally {
      db.close();
    }
  }
  console.log("PASS 5 return states, focused panel and chat, 15 minute follow-up, restart, menu, repeat query and context reset, unread and drafts intact, no dispatch or outbox");
} finally {
  fs.rmSync(home, {recursive: true, force: true, maxRetries: 5});
}
