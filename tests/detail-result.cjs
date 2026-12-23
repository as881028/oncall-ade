// Compare the two routes in fresh desktops. The isolated worker never launches a provider.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {DatabaseSync} = require("node:sqlite");
const {setTimeout:delay} = require("node:timers/promises");

const binary = process.argv[2] || path.resolve(__dirname,"../apps/desktop/src-tauri/target/debug/oncall-ade");
const now = Math.floor(Date.now()/1000);
// Two platform environments plus a second team make both filters meaningful.
const cases = ["ASK-101","ASK-102","ASK-103"].map((id,i) => ({
  id,title:"測試工單 " + id, service:"GitLab",env:i === 0 ? "prod" : "stage",team:i === 2 ? "交付" : "平台",assignee:"demo",
  opened:now-120+i,updated:now-60+i,severity:2,update:{seq:i+1,at:now-60+i,events:["Assigned"]},
}));
cases[1].sessions = {standard:{state:"done",turns:[{
  time:now-30,question:"首次唯讀查證",answer:"建置仍在進行中",
  evidence:Array.from({length:48},(_,i) => "GitLab · 已執行的建置步驟 " + (i+1)),
}]}};
// This review was already available before the question. A missing prompt
// would cause startup reconciliation to register an unrelated new event.
cases[1].review = {revision:2};
cases[1].prompt = {kind:"review",revision:2,severity:2,updated:cases[1].updated,until:0};

async function run(home,scenario) {
  const db = new DatabaseSync(path.join(home,"investigations.sqlite"));
  db.exec("PRAGMA busy_timeout=2000; CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  db.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
    config:{ai:true,logs:true,auto:false,scenario,jira:"preview",skill:"oncall",onboarded:true,team:"平台",feedback:false},
    cases:Object.fromEntries(cases.map(c => [c.id,c])),model:{restored:true,update_seq:cases.length},
  }));
  const snapshot = () => {
    const b = JSON.parse(db.prepare("SELECT data FROM workspace WHERE id=1").get().data);
    const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
    assert.deepEqual(rows.map(c => [c.id,c.update]),cases.map(c => [c.id,c.update]));
    assert.deepEqual(rows[0].sessions,{});
    assert.deepEqual(Object.keys(rows[1].sessions),["standard"]);
    assert.equal(rows[1].sessions.standard.state,"done");
    assert.deepEqual(rows[1].sessions.standard.turns,cases[1].sessions.standard.turns);
    assert.deepEqual(rows[2].sessions,{});
    assert.equal(b.model.update_seq,cases.length);
    assert.equal(b.model.generation,0);
    assert.deepEqual(b.model.queued,[]);
    assert.deepEqual(b.pending,[]);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n,0);
    assert.doesNotMatch(JSON.stringify([b,rows]),/question_links|下一筆尚未送出的本機指令|確認建置的剩餘時間/);
    assert.equal(fs.existsSync(path.join(home,".local/share/oncall-ade/runtime")),false);
    return b;
  };
  const child = spawn(binary,[],{timeout:50000,stdio:["ignore","pipe","inherit"],env:{
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
    HOME:home,ADE_TEST_HOME:home,ADE_PLATFORM_TEST:"1",ADE_PREVIEW_TEST:"1",ADE_TEST_HOLD_CHAT:"1",
  }});
  const closed = once(child,"close");
  let log = "";
  child.stdout.setEncoding("utf8").on("data",data => {log += data;});
  try {
    const until = Date.now()+30000;
    while (!log.includes("ADE rendered 4") && Date.now()<until && child.exitCode === null && child.signalCode === null)
      await Promise.race([closed,delay(100)]);
    assert.match(log,/ADE rendered 4/);
    const held = snapshot();
    assert.equal(held.model.subscription,true);
    assert.equal(held.model.status,"OpenCode 調查中");
    assert.equal(held.model.question,"ASK-101 目前進度如何？");
    assert.deepEqual(held.model.sent,{time:held.model.since,after_message:0,cases:["ASK-101"]});
    assert.deepEqual(held.agent.messages,[]);
    fs.writeFileSync(path.join(home,"release-chat"),"",{flag:"wx"});
    const [code,signal] = await closed;
    assert.equal(code,0,scenario + " exit " + (signal || code));
    assert.match(log,/ADE smoke passed \(hidden\)/);
    const b = snapshot();
    assert.equal(b.model.question,"");
    assert.equal(b.model.subscription,false);
    assert.equal(b.agent.messages.length,1);
    const [reply] = b.agent.messages;
    assert.equal(reply.question,held.model.question);
    assert.deepEqual(reply.sent,held.model.sent);
    assert.match(reply.text,/OpenCode 未取得本輪可核對的工具證據/);
    const steps = [...log.matchAll(/ADE rendered (\d+)/g)].map(m => Number(m[1]));
    assert.deepEqual(steps,[4,scenario === "detail-result" ? 1 : 2]);
    console.log("PASS",scenario,steps[1],"click(s) to the reply, no extra work, persisted draft or outbox");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    db.close();
  }
}
async function main() {
  for (const scenario of ["detail-result-baseline","detail-result"]) {
    const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"ade-detail-result-"));
    try { await run(home,scenario); }
    finally { fs.rmSync(home,{recursive:true,force:true,maxRetries:5}); }
  }
}
main().catch(error => {console.error(error);process.exitCode = 1;});
