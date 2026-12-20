// The isolated OpenCode worker waits for release-chat, then denies the call.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawn,execFileSync} = require("node:child_process");
const {once} = require("node:events");
const {DatabaseSync} = require("node:sqlite");
const {setTimeout:delay} = require("node:timers/promises");

const binary = process.argv[2] || path.resolve(__dirname,"../apps/desktop/src-tauri/target/debug/oncall-ade");
async function run(home,scenario) {
  const now = Math.floor(Date.now()/1000);
  const cases = ["ASK-101","ASK-102"].map((id,i) => ({
    id,title:"測試工單 " + id, service:"GitLab",env:"stage",team:"平台",assignee:"demo",
    opened:now-120+i,updated:now-60+i,severity:2,update:{seq:i+1,at:now-60+i,events:["Assigned"]},
  }));
  const db = new DatabaseSync(path.join(home,"investigations.sqlite"));
  db.exec("PRAGMA busy_timeout=2000; CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  db.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
    config:{ai:true,logs:true,auto:false,scenario,jira:"preview",skill:"oncall",onboarded:true,team:"平台",feedback:false},
    cases:Object.fromEntries(cases.map(c => [c.id,c])),model:{restored:true,update_seq:2},
  }));
  const snapshot = () => {
    const b = JSON.parse(db.prepare("SELECT data FROM workspace WHERE id=1").get().data);
    const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
    assert.deepEqual(rows.map(c => [c.id,c.update,c.sessions]),cases.map(c => [c.id,c.update,{}]));
    assert.equal(b.model.update_seq,2);
    assert.equal(b.model.generation,0);
    assert.deepEqual(b.model.queued,[]);
    assert.deepEqual(b.pending,[]);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n,0);
    assert.doesNotMatch(JSON.stringify([b,rows]),/question_links|下一筆尚未送出的本機指令|還有哪些影響需要確認/);
    assert.equal(fs.existsSync(path.join(home,".local/share/oncall-ade/runtime")),false);
    return b;
  };
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
    HOME:home,ADE_TEST_HOME:home,ADE_PLATFORM_TEST:"1",ADE_PREVIEW_TEST:"1",
  };
  const child = spawn(binary,[],{timeout:50000,stdio:["ignore","pipe","inherit"],env:{...env,ADE_TEST_HOLD_CHAT:"1"}});
  const closed = once(child,"close");
  let log = "";
  child.stdout.setEncoding("utf8").on("data",data => {log += data;});
  try {
    const until = Date.now()+30000;
    while (!log.includes("ADE rendered 4") && Date.now()<until && child.exitCode === null && child.signalCode === null)
      await Promise.race([closed,delay(100)]);
    assert.match(log,/ADE rendered 4/);
    const held = snapshot(), commands = held.agent.messages;
    assert.equal(held.model.subscription,true);
    assert.equal(held.model.status,"OpenCode 調查中");
    assert.equal(held.model.question,"ASK-101 目前進度如何？");
    assert.deepEqual(held.model.sent,{time:held.model.since,after_message:0,cases:["ASK-101"]});
    assert.equal(commands.length,scenario === "interrupted-command" ? 1 : 0);
    if (commands.length) {
      assert.equal(commands[0].question,"查狀態 ASK-102");
      assert.equal(commands[0].case_status,true);
      assert.deepEqual(commands[0].topics,["ASK-102"]);
    }
    fs.writeFileSync(path.join(home,"release-chat"),"",{flag:"wx"});
    const [code,signal] = await closed;
    assert.equal(code,0,scenario + " exit " + (signal || code));
    assert.match(log,/ADE smoke passed \(hidden\)/);
    const b = snapshot(), reply = b.agent.messages.at(-1);
    assert.deepEqual(b.agent.messages.slice(0,-1),commands);
    assert.equal(b.model.question,"");
    assert.equal(b.model.subscription,false);
    assert.equal(reply.question,held.model.question);
    assert.deepEqual(reply.sent,held.model.sent);
    assert.match(reply.text,/OpenCode 未取得本輪可核對的工具證據/);
    if (scenario === "interrupted-case") {
      db.exec("UPDATE workspace SET data=json_set(data,'$.config.scenario','interrupted-reopen') WHERE id=1");
      const again = execFileSync(binary,[],{env,encoding:"utf8",timeout:30000});
      assert.match(again,/ADE smoke passed \(hidden\)/);
      assert.deepEqual(snapshot().agent.messages,b.agent.messages);
    }
    console.log("PASS",scenario,"unchanged unread cases, no extra requests, stored links or outbox");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    db.close();
  }
}

async function main() {
  for (const scenario of ["interrupted-command","interrupted-case","interrupted-rejected"]) {
    const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"ade-interrupted-"));
    try { await run(home,scenario); }
    finally { fs.rmSync(home,{recursive:true,force:true,maxRetries:5}); }
  }
}
main().catch(error => {console.error(error);process.exitCode = 1;});
