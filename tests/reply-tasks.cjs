// Exercise prior-day replies in an isolated desktop, then restart after reassignment.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-reply-tasks-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const midnight = new Date().setHours(0, 0, 0, 0) / 1000;
  const ids = Array.from({length:16}, (_, i) => "FLW-" + (501 + i));
  const cases = Object.fromEntries(ids.map((id, i) => {
    const at = midnight - 3600 + i;
    const changed = i < 9, closed = i === 14;
    const updated = changed || closed ? now : at - 180;
    const due = i >= 9 && i < 12;
    // 13 waits, 14 has only a draft, 15 has closed and 16 has a deferred draft.
    const contact = i === 13 ? undefined : {at, next:due ? 0 : i === 12 ? now + 3600 : null};
    return [id, {
      id, title:"建置服務 " + id, service:"build", env:"stage", team:"平台",
      assignee:"demo", severity:2, opened:at - 300, updated, changed, closed, contact,
      source_version:"version-" + id,
      // FLW-502 was registered yesterday. Today's public comment has been
      // read, but the Ticket still needs a recheck.
      signal:i === 1 ? {origin:"Jira", owner:id, symptom:"build"} : undefined,
      reply_comment:i === 1 ? {registered:at, from:"previous", through:"version-" + id, at:now} : undefined,
      update:i === 1 ? undefined : {seq:i + 1, at:now, events:[changed ? "Edited" : due ? "FollowupDue" : "Assigned"]},
      sessions:{standard:{state:"done", turns:[{
        time:at - 120, question:"首次唯讀查證", answer:"建置完成", evidence:["原始查證證據 " + id],
      }]}},
      review:changed || closed ? {revision:2} : {revision:2, at:at - 60, draft:"未送出的草稿 " + id},
      prompt:i === 15 ? {kind:"draft", revision:2, updated, severity:2, until:now + 1800} : undefined,
    }];
  }));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, advanced_ui:process.argv.includes("--advanced"), scenario:"reply-tasks", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      cases, model:{restored:true, update_seq:ids.length},
    }));
  } finally {
    seed.close();
  }

  let retimed;
  for (let run = 0; run < 2; run++) {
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
      assert.deepEqual(rows.map(c => c.id), ids);
      for (const c of rows) {
        const before = cases[c.id];
        assert.deepEqual(c.sessions.standard.turns, before.sessions.standard.turns);
        assert.deepEqual(c.reply_comment, before.reply_comment);
        assert.equal(c.assignee, run && c.id === "FLW-509" ? "other" : "demo");
        if (c.assignee === "demo") assert.deepEqual(c.update, before.update);
        if (c.id === "FLW-511") {
          retimed ??= c.contact;
          assert.deepEqual(c.contact, retimed);
          assert.equal(c.contact.at, before.contact.at);
          assert.ok(c.contact.next >= now + 1800 && c.contact.next <= Math.floor(Date.now() / 1000) + 1800);
          assert.equal(c.prompt.until, c.contact.next);
        } else if (c.id === "FLW-512") {
          assert.equal(c.contact, undefined);
          assert.equal(c.prompt.kind, "draft");
          assert.equal(c.review.draft, before.review.draft);
        } else {
          assert.deepEqual(c.contact, before.contact);
        }
      }
      assert.deepEqual(rows[15].prompt, cases["FLW-516"].prompt);
      const messages = b.agent.messages;
      assert.equal(messages.length, 8 + run);
      assert.deepEqual(messages[0].page, ["waiting", 0]);
      assert.deepEqual(messages[0].topics, ids.slice(9, 13));
      assert.ok(messages[1].daily_start >= midnight);
      assert.equal(messages[4].case_status, true);
      assert.deepEqual(messages[4].topics, ["FLW-512"]);
      for (const n of [3, 4, 6, 7, 8, ...(run ? [9] : [])]) {
        const m = messages[n - 1], second = n === 4 || n === 7;
        const visible = n === 9 ? [...ids.slice(0, 8), "FLW-510"] : ids.slice(0, n < 8 ? 12 : 10);
        assert.deepEqual(m.page, ["reply_tasks", second ? 1 : 0]);
        assert.equal(m.page_state.total, visible.length);
        assert.deepEqual(m.topics, second ? visible.slice(10) : visible.slice(0, 10));
      }
      assert.doesNotMatch(JSON.stringify(messages), /原始查證證據|未送出的草稿/);
      assert.doesNotMatch(JSON.stringify([b, rows]), /跨日未送出的問題/);
      assert.equal(b.model.generation, 0);
      assert.equal(b.model.question, "");
      assert.deepEqual(b.model.queued, []);
      assert.deepEqual(b.pending, []);
      assert.equal(b.model.update_seq, ids.length);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
      if (!run) db.exec("UPDATE cases SET body=json_set(body,'$.assignee','other') WHERE id='FLW-509'");
    } finally {
      db.close();
    }
  }
  console.log("PASS reply rechecks behind an urgent ticket, source gap, rescheduling, reassignment, focus and read comment revision");
  console.log("PASS prior-day reply tasks, 9 changed and 3 due, numbered lookup, next task, retime, undo, refreshed list, draft, restart and reassignment without extra unread, dispatch or outbox");
} finally {
  fs.rmSync(home, {recursive:true, force:true, maxRetries:5});
}
