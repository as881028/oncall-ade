// Only synthetic profiles. Exercise the installed binary and the actual WebView.
const assert = require("node:assert/strict");
const {spawn, spawnSync} = require("node:child_process");
const {mkdtempSync, rmSync, readdirSync} = require("node:fs");
const {join, resolve} = require("node:path");
const {setTimeout: sleep} = require("node:timers/promises");
const {DatabaseSync} = require("node:sqlite");
const exe = resolve(process.argv[2] || "apps/desktop/src-tauri/target/debug/oncall-ade");
const home = mkdtempSync("/tmp/ade-cli-");
const env = {HOME:home, PATH:process.env.PATH, TMPDIR:home, ADE_TEST_HOME:home,
  ADE_NATIVE_UI:"1", ADE_PREVIEW_TEST:"1", ADE_PLATFORM_TEST:"1", ADE_OPENCODE_REFERENCE_TOOLS:'{"desk_manual":"sop","desk_search":"history"}'};
const id = "OPS-401";
function run(args,input) {
  const r = spawnSync(exe,args,{env, input, encoding:"utf8",timeout:8000});
  assert.ifError(r.error);
  assert.doesNotMatch(r.stdout + r.stderr,/PRIVATE_PROBE|PRIVATE_DRAFT|PRIVATE_OTHER/);
  return r;
}
function read(args,input,status=0) {
  const r = run(args,input);
  assert.equal(r.status,status, [args,r.stdout,r.stderr].join("\n"));
  return JSON.parse(r.stdout);
}
const sample = require("../apps/desktop/src/testVerbatimFinal.json");
const current = {tool:"desk_ticket",input:{id}, output:"OPS-401 工單延遲"};
const monitor = {tool:"desk_monitor",input:{id}, output:"OPS-401 監控 231ms"};
const sop = text => ({tool:"desk_manual",input:{keywords:"服務延遲"},output:{result:text}});
const replay = (tools,answer=sample.sopReply) => JSON.stringify({tools,answer});
function offline() {
  for(const [body,stop] of [["ABC123",false],["OPS-401",false],["ABC-123",true],["ops-402",true],["ＡＢＣ－１２３",true],["%41BC-123",true]]) {
    const r = read(["probe",id,"sop"], JSON.stringify({result:body}),stop?1:0);
    assert.equal(r.validation,stop?"stopped":"passed");
    assert.equal(r.scope,"isolated_company");
    if(stop) assert(r.rules.some(e=>e.stage==="sop" && e.rule_id==="S001" && e.field_path==="source.result"));
    else assert.equal(r.reference,"references");
    assert.equal(r.adoption,undefined);
  }
  const hidden=read(["probe",id,"sop"],'{"result":"PRIVATE_PROBE","result":"duplicate"}');
  assert.equal(hidden.reference,"quarantined");
  assert.equal(hidden.rules[0].rule_id,"F003");
  const error=read(["probe",id,"current"],'{"isError":true,"text":"PRIVATE_PROBE"}');
  assert.equal(error.tool_failed,true);
  const bad=read(["probe",id],replay([{...current,input:{id:"OPS-499"}}]),1);
  assert.equal(bad.rules[0].field_path,"input");
  assert.equal(read(["probe",id],replay([current,monitor])).adoption,"verified");
  assert.equal(read(["probe",id],replay([current,monitor,sop("ABC123")])).adoption,"unverified");
  assert.equal(read(["probe",id],replay([current,monitor,sop("ABC-123")]),1).adoption,"rejected");
  assert.equal(read(["probe",id],replay([current],{conclusion:"查證",evidence:["PRIVATE_PROBE"]})).adoption,"unverified");
  for(const input of ["PRIVATE_PROBE",'{"tools":[],"answer":"a","answer":"b"}',"x".repeat(1024*1024+1)]) {
    assert.equal(run(["probe",id],input).status,2);
  }
  assert.equal(run(["probe",id,"unknown"],"PRIVATE_PROBE").status,2);
  assert.equal(run(["probe",id,"current"],Buffer.from([255,254])).status,2);
  assert.equal(run(["probe",id,"current"],"").status,2);
  assert.equal(run(["--inspect","diag"]).status,2);
  const history = read(["probe",id,"history"],JSON.stringify({result:{results:[{key:"HIST-12",summary:"手動核對版本"}]}}));
  assert.equal(history.reference,"references");
  assert.deepEqual(readdirSync(home),[]);
  console.log("PASS offline scope, protocol, malformed data, evidence, no profile or database");
}
async function main() {
  offline();
  if(process.argv.includes("--offline"))return;
  assert.equal(run(["diag"]).status,2);
  const now = Math.floor(Date.now()/1000);
  const ticket={id,title:"工單延遲",service:"Jira",env:"stage",assignee:"demo",team:"平台",
    severity:2,opened:now-180,updated:now-60,source_version:"first",review:{draft:"PRIVATE_DRAFT"}};
  const file=join(home,"investigations.sqlite");
  const db=new DatabaseSync(file);
  db.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  db.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
    config:{ai:true,logs:true,auto:false,scenario:"inspect",jira:"preview",skill:"oncall",feedback:false,onboarded:true,team:"平台"},
    cases:{[id]:ticket,"OPS-402":{...ticket,id:"OPS-402",title:"PRIVATE_OTHER",assignee:"other"}}, model:{restored:true}}));
  db.close();
  const child=spawn(exe,["--inspect"],{env,stdio:["ignore","ignore","inherit"]});
  let follow;
  try {
    for(let i=0;i<100;i++){
      if(run(["diag"]).status===0 || child.exitCode!==null || child.signalCode) break;
      await sleep(70);
    }
    const diag=read(["diag"]);
    assert.equal(diag.enabled,true);
    follow=spawn(exe,["diag","--follow"],{env});
    let log="";
    follow.stdout.on("data",s=>log+=s);
    for(let i=0;i<40 && run(["card",id]).status!==0;i++)await sleep(80);
    const currentCard=read(["card",id]);
    assert.equal(run(["preview",id],JSON.stringify({tools:[current]})).status,2);
    assert.equal(run(["preview","OPS-402"],replay([current])).status,2);
    assert.equal(currentCard.card.id,id);
    assert.equal(currentCard.card.title,ticket.title);
    assert(currentCard.card.action && currentCard.card.system && currentCard.card.label);
    assert.equal(run(["card","OPS-402"]).status,2);
    assert.equal(run(["card","OPS-40"]).status,2);
    const before=new DatabaseSync(file,{readOnly:true});
    const stored=()=>before.prepare("SELECT body FROM cases WHERE id=?").get(id).body;
    const original=stored();
    for(const [tools,adoption] of [[[current,monitor],"verified"],[[current,monitor,sop("ABC123")],"unverified"],[[current,monitor,sop("ABC-123")],"rejected"]]){
      const r=read(["preview",id],replay(tools),adoption==="rejected"?1:0);
      assert.equal(r.adoption,adoption);
      assert.equal(r.card.id,id);
      assert.equal(r.card.state,adoption==="verified"?"done":"blocked");
      if(adoption==="rejected")assert.match(r.card.issue,/REJECTED/);
      assert.equal(stored(),original);
      assert.deepEqual(read(["card",id]).card,currentCard.card);
    }
    assert.equal(before.prepare("SELECT count(*) n FROM outbox").get().n,0);
    before.close();
    assert.deepEqual(read(["diag"]),diag);
    for(let i=0;i<40 && !log;i++)await sleep(50);
    assert.deepEqual(JSON.parse(log.trim()),diag);
    console.log("PASS live diagnostic stream, one-ticket card and three previews, original case, diagnostics and outbox unchanged");
  } finally {
    follow?.kill();
    child.kill();
    if(child.exitCode===null && !child.signalCode) await new Promise(resolve=>child.once("exit",resolve));
  }
  assert.equal(run(["card",id]).status,2);
}
main().finally(()=>rmSync(home,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
