// The hidden desktop holds its test worker without opening an OpenCode session.
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");
const {setTimeout:delay} = require("node:timers/promises");

async function run(home,scenario) {
  const queue = scenario.startsWith("question-queue");
  const binary = process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade");
  const file = path.join(home, "investigations.sqlite");
  const now = Math.floor(Date.now()/1000);
  const cases = ["ASK-101","ASK-102"].map((id,i) => ({
    id, title:"測試工單 " + id, service:"GitLab", env:"stage", team:"平台", assignee:"demo",
    opened:now-120+i, updated:now-60+i, severity:2,
    update:{seq:i+1, at:now-60+i, events:["Assigned"]},
  }));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true,logs:true,auto:false,scenario,jira:"preview",
        skill:"oncall",onboarded:true,team:"平台",feedback:false},
      cases:Object.fromEntries(cases.map(c => [c.id,c])),model:{restored:true,update_seq:2},
    }));
  } finally {
    seed.close();
  }
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
    HOME:home,ADE_TEST_HOME:home,ADE_PLATFORM_TEST:"1",ADE_PREVIEW_TEST:"1",
  };
  const db = new DatabaseSync(file,{readOnly:true});
  const child = spawn(binary, [], {
    timeout:50000,stdio:["ignore","pipe","inherit"],
    env:{...env,ADE_TEST_HOLD_CHAT:"1",...(queue && {ADE_TEST_HOLD_LOCAL_CHAT:"1"})},
  });
  const closed = once(child,"close");
  let output = "";
  child.stdout.setEncoding("utf8").on("data", data => {output += data;});
  try {
    db.exec("PRAGMA busy_timeout=2000");
    const snapshot = () => {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace WHERE id=1").get().data);
      const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
      assert.deepEqual(rows.map(c => [c.id,c.update,c.sessions]),cases.map(c => [c.id,c.update,{}]));
      assert.equal(b.model.generation,0);
      assert.equal(b.model.update_seq,2);
      assert.deepEqual(b.model.queued,[]);
      assert.deepEqual(b.pending,[]);
      assert.doesNotMatch(JSON.stringify([b,rows]),/question_links|正在撰寫的下一筆指令/);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n,0);
      assert.equal(fs.existsSync(path.join(home,".local/share/oncall-ade/runtime")),false);
      return b;
    };
    const deadline = Date.now()+30000;
    while (!output.includes("ADE rendered 4") && Date.now()<deadline &&
        child.exitCode === null && child.signalCode === null)
      await Promise.race([closed,delay(100)]);
    assert.match(output,/ADE rendered 4/);
    const held = snapshot();
    assert.equal(held.model.subscription,!queue);
    if (!queue) assert.equal(held.model.status,"OpenCode 調查中");
    assert.equal(held.model.question,"ASK-101 目前進度如何？");
    assert.deepEqual(held.model.sent,{time:held.model.since,after_message:0,cases:["ASK-101"]});
    assert.equal(held.agent.messages.length,queue ? 0 : 23);
    for (const m of held.agent.messages) {
      assert.equal(m.question,"查狀態 ASK-102");
      assert.equal(m.case_status,true);
      assert.deepEqual(m.topics,["ASK-102"]);
      assert.equal(m.sent,undefined);
    }
    fs.writeFileSync(path.join(home,"release-chat"),"",{flag:"wx"});
    const [code,signal] = await closed;
    assert.equal(code,0,"Desktop did not finish after release " + (signal || code));
    assert.match(output,/ADE smoke passed \(hidden\)/);
    const b = snapshot();
    assert.equal(b.model.question,"");
    assert.equal(b.model.subscription,false);
    if (queue) {
      assert.equal(b.agent.messages.length,3);
      for (const [i,m] of b.agent.messages.entries()) {
        assert.equal(m.question,held.model.question);
        assert.equal(m.number,i+1);
        assert.equal(m.sent.after_message,0);
        assert.deepEqual(m.sent.cases,["ASK-101"]);
        assert.match(m.text,/來源摘要/);
        assert.ok(m.evidence.length);
      }
      console.log("PASS",scenario,"three identical platform questions, selected middle reply, preserved draft, no extra queued work or writes",
        scenario.endsWith("-detail") ? "two round trips via ticket" : scenario.endsWith("-away") ? "then interrupted first reply" : "");
      return;
    }
    assert.equal(b.agent.messages.length,25);
    assert.deepEqual(b.agent.messages.slice(0,23),held.agent.messages);
    const [answer,last] = b.agent.messages.slice(23);
    assert.equal(answer.question,held.model.question);
    assert.deepEqual(answer.sent,held.model.sent);
    assert.match(answer.text,/OpenCode 未取得本輪可核對的工具證據/);
    assert.equal(last.case_status,true);
    assert.equal(last.question,"查狀態 ASK-102");
    assert.equal(last.sent,undefined);
    const state = new DatabaseSync(file);
    try {
      state.exec("UPDATE workspace SET data=json_set(data,'$.config.scenario','question-return-reopen') WHERE id=1");
    } finally {
      state.close();
    }
    const again = execFileSync(binary,[],{env,encoding:"utf8",timeout:30000});
    assert.match(again,/ADE smoke passed \(hidden\)/);
    const reopened = snapshot();
    assert.deepEqual(reopened.agent.messages,b.agent.messages);
    assert.equal(reopened.model.question,"");
    console.log("PASS pending question beyond 40 rows, delayed reply before a newer receipt, original link and back, draft selection, unchanged unread state, no extra work or stored shortcut after restart");
  } finally {
    db.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
}

async function main() {
  for (const scenario of ["question-queue","question-queue-away","question-queue-detail","question-return"]) {
    const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"ade-question-return-"));
    try { await run(home,scenario); }
    finally { fs.rmSync(home,{recursive:true,force:true,maxRetries:5}); }
  }
}
main().catch(error => {console.error(error);process.exitCode = 1;});
