// Exercise the same summary in an isolated desktop before and after reassignment.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-daily-replies-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const start = new Date().setHours(0, 0, 0, 0) / 1000;
  const now = Math.floor(Date.now() / 1000);
  const cases = {};
  for (let i = 0; i < 16; i++) {
    const id = "RPL-" + (100 + i);
    const at = i === 15 ? start - 1 : Math.max(start, now - 300);
    const updated = i === 11 || i === 12 ? now : at - 180;
    const next = i < 10 ? now + 3600 + i * 60 : i === 10 ? 0 : null;
    cases[id] = {
      id, title:"服務工單 " + id, service:"daily", env:"stage", team:"平台",
      assignee:"demo", severity:2, opened:at - 300, updated, changed:i === 11, closed:i === 12,
      update:{seq:i + 1, at:updated, events:["Assigned"]}, source_version:"version-" + id,
      sessions:{standard:{state:"done", turns:[{
        time:at - 120, question:"首次唯讀查證", answer:"服務正常", evidence:["原始證據 " + id],
      }]}},
      review:{revision:2, at:at - 60, draft:"未送出的草稿 " + id},
      // Neither a draft nor the operator's own Jira comment counts as a registration.
      reply_base:i === 14 ? "original-" + id : undefined,
      contact:i === 13 || i === 14 ? undefined : {at, next},
    };
  }
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:"daily-replies", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, model:{restored:true, update_seq:Object.keys(cases).length},
    }));
  } finally {
    seed.close();
  }

  let message;
  for (let run = 0; run < 3; run++) {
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
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(row => JSON.parse(row.body));
      assert.deepEqual(rows.map(c => c.id), Object.keys(cases));
      for (const c of rows) {
        const original = cases[c.id];
        assert.deepEqual(c.sessions.standard.turns, original.sessions.standard.turns);
        assert.equal(c.source_version, original.source_version);
        assert.equal(c.assignee, run === 2 && c.id === "RPL-110" ? "other" : "demo");
        if (c.id === "RPL-101") {
          assert.equal(c.contact, undefined);
          assert.equal(c.prompt.kind, "draft");
          assert.equal(c.review.draft, original.review.draft);
        } else {
          const next = c.id === "RPL-100" ? 0 : c.assignee === "other" ? null : original.contact?.next;
          assert.deepEqual(c.contact, original.contact && {...original.contact, next});
          if (next != null) {
            assert.equal(c.prompt.kind, "follow_up");
            assert.equal(c.prompt.until, next);
          }
        }
      }
      assert.equal(rows[14].reply_base, cases["RPL-114"].reply_base);
      assert.equal(b.agent.messages.length, 1);
      message ??= b.agent.messages[0];
      assert.equal(message.title, "每日總結");
      assert.equal(message.daily_start, start);
      assert.deepEqual(b.agent.messages[0], message);
      assert.doesNotMatch(JSON.stringify(message), /未送出的草稿|原始證據|當日已登記外部回覆/);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.doesNotMatch(JSON.stringify([b, rows]), /回覆清單未送出的提問/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      if (run === 1) {
        const moved = rows.find(c => c.id === "RPL-110");
        moved.assignee = "other";
        db.prepare("UPDATE cases SET body=? WHERE id=?").run(JSON.stringify(moved), moved.id);
      }
    } finally {
      db.close();
    }
  }
  console.log("PASS daily replies, 13 tickets, paging, four states, advance, undo, focus, preserved draft, restart and reassignment without dispatch or outbox");
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}
