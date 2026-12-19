// Capture the second page before approval, after approval and after recording a reply.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-work-overview-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000), updated = now - 900;
  const ids = Array.from({length:12}, (_, i) => "OPS-" + (101 + i));
  const cases = Object.fromEntries(ids.map((id, i) => [id, {
    id, title: "建置工單 " + id, service:"build", env:"stage", team:"平台",
    assignee:"demo", severity:2, opened:updated - 300 + i, updated,
    update:{seq:i + 1, at:updated, events:["Assigned"]}, source_version:"version-" + id,
    sessions:{standard:{state:"done", turns:[{
      time:now - 840, question:"首次唯讀查證", answer:"建置完成", evidence:["GitLab · 建置完成"],
    }]}},
    review:{revision:1}, prompt:{kind:"review", until:0, revision:1, severity:2, updated},
  }]));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:"work-overview", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, model:{restored:true, update_seq:ids.length}, agent:{recent:["OPS-112"]},
    }));
  } finally {
    seed.close();
  }
  let recorded;
  for (let run = 0; run < 2; run++) {
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"), [], {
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
      assert.deepEqual(rows.map(c => c.id), ids);
      for (const c of rows) {
        assert.deepEqual(c.sessions.standard.turns, cases[c.id].sessions.standard.turns);
        if (c.assignee === "demo") assert.deepEqual(c.update, cases[c.id].update);
        if (c.id !== "OPS-111") {
          assert.equal(c.contact, undefined);
          continue;
        }
        recorded ??= c.contact;
        assert.deepEqual(c.contact, recorded);
        assert.ok(recorded.next >= recorded.at + 30 * 60);
        assert.equal(c.review.note, "使用者確認建置已恢復");
        assert.equal(c.prompt.kind, "follow_up");
        assert.equal(c.prompt.until, recorded.next);
      }
      const messages = b.agent.messages;
      assert.equal(messages.length, 8);
      for (const [i, m] of messages.slice(0, 6).entries()) {
        const second = i % 2;
        const expected = second ? ids.slice(10) : ids.slice(0, 10);
        if (i === 5) expected.reverse();
        assert.equal(m.title, "工作總覽");
        assert.deepEqual(m.page, ["open", second]);
        assert.equal(m.pages, 2);
        assert.deepEqual(m.topics, expected);
        if (run && i === 3) {
          assert.equal(m.page_state, undefined);
          continue;
        }
        assert.equal(m.page_state.total, 12);
        assert.deepEqual(m.page_state.rows.map(item => item.id), expected);
      }
      const status = i => messages[i].page_state.rows.find(item => item.id === "OPS-111");
      assert.equal(status(1).kind, "review");
      if (!run) assert.equal(status(3).kind, "draft");
      assert.equal(status(5).kind, "follow_up");
      assert.equal(status(5).until, recorded.at + 15 * 60);
      assert.deepEqual(messages.slice(6).map(m => [m.question, m.topics, m.return_status, m.case_status, m.sent]), [
        ["第二張可以轉回嗎？", ["OPS-111"], true, undefined, undefined],
        ["查狀態 第 1 張", ["OPS-112"], undefined, true, undefined],
      ]);
      assert.match(messages[3].text, /建議轉回/);
      assert.match(messages[5].text, /分鐘後跟進/);
      assert.doesNotMatch(JSON.stringify(messages), /使用者確認建置已恢復|GitLab · 建置完成/);
      assert.doesNotMatch(JSON.stringify([b, rows]), /總覽中的未送出問題/);
      assert.deepEqual(b.agent.recent, ["OPS-112"]);
      assert.equal(b.model.update_seq, ids.length);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      if (!run) {
        // Preserve the host's 64-bit page prefixes when removing one legacy field.
        db.exec("UPDATE workspace SET data=json_remove(data,'$.agent.messages[3].page_state')");
        db.exec("UPDATE cases SET body=json_set(body,'$.assignee','other') WHERE id='OPS-101'");
      }
    } finally {
      db.close();
    }
  }
  console.log("PASS 12 cases, original page order, live review and draft, follow-up reordering and retime, second-page numbered lookups and invalid input, legacy page, reassignment and restart, no dispatch or outbox");
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}
