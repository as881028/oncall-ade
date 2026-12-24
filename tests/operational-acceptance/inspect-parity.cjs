// A single real WebView investigation per fixture. Compare the preview taken
// before dispatch with the resulting card, raw reply and diagnostic decision.
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const {resolve} = require("node:path");
const {DatabaseSync} = require("node:sqlite");
const sample = require("../../apps/desktop/src/testVerbatimFinal.json");
const id = "OPS-401";
exports.run = async ({home,state,workspace,env,run,started,completed,company})=>{
  const entry=JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE);
  const {sopBody,expect}=entry;
  const dbfile = state + "/company/assigned-" + workspace + "/investigations.sqlite";
  const fs = require("node:fs");
  fs.mkdirSync(require("node:path").dirname(dbfile),{recursive:true});
  const db = new DatabaseSync(dbfile);
  db.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  db.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
    config:{ai:true,logs:true,auto:false,advanced_ui:true,scenario:"inspect-parity",jira:"company",skill:"oncall",onboarded:true,team:"平台",feedback:false}}));
  db.close();
  fs.writeFileSync(home+"/workers.entry",JSON.stringify(entry));
  company.ticketSop=!!sopBody;
  const tools=[
    {tool:"desk_ticket",input:{id},output:sample.sopReply.evidence[0]},
    {tool:"desk_monitor",input:{id},output:sample.sopReply.evidence[1]},
    {tool:"desk_manual",input:{keywords:"服務延遲"},output:JSON.stringify({result:sopBody})},
  ];
  if(!sopBody)tools.pop();
  const input=JSON.stringify({tools,answer:JSON.stringify(sample.sopReply,null,2)});
  const local={HOME:home,ADE_TEST_HOME:state,ADE_OPENCODE_REFERENCE_TOOLS:'{"desk_manual":"sop"}'};
  let predicted,observed;
  company.inspectStep=(binary,step)=>{
    function query(cmd){
      const args=cmd==="diag"?[cmd]:[cmd,id];
      const r=spawnSync(binary,args,{env:local,encoding:"utf8",input,timeout:6000});
      assert.equal(r.status,0,cmd+" "+r.stderr);
      return JSON.parse(r.stdout);
    }
    if(step===91){
      assert(!predicted);
      predicted=query("preview");
      const offline=query("probe");
      assert.equal(offline.evidence_count,2);
      assert.equal(predicted.evidence_count,2);
      assert.equal(offline.adoption,expect);
      assert.equal(predicted.adoption,expect);
      assert.deepEqual(predicted.rules,offline.rules);
      assert(!query("card").card.generation,"preview must not create an attempt");
    }else{
      assert.equal(step,92);
      observed=query("card");
      if(expect==="verified"){
        assert.equal(predicted.card.progress.at,predicted.at);
        assert(observed.card.progress.at>=predicted.at && observed.card.progress.at<=observed.at);
        // A preview cannot predict the time the model will finish.
        delete observed.card.progress.at;
        delete predicted.card.progress.at;
      }
      assert.deepEqual(observed.card,predicted.card);
      const rules=query("diag").runs.flatMap(r=>r.events.filter(e=>e.rule_id && e.stage==="sop"))
        .map(({stage,reason,rule_id,field_path})=>({stage,reason,rule_id,field_path}));
      assert.deepEqual(rules,predicted.rules.filter(r=>r.stage==="sop"));
    }
  };
  const calls=started.length;
  const result=await run({...env,...local,ADE_INSPECT_PARITY:"1"});
  assert.match(result,/ADE smoke passed/);
  assert(observed && predicted);
  assert.equal(started.length,calls+1);
  assert.equal(completed.at(-1),id);
  const stored=new DatabaseSync(dbfile);
  const session=JSON.parse(stored.prepare("SELECT body FROM cases WHERE id=?").get(id).body).sessions.standard;
  if (sopBody) require("./entry-host.cjs").assertReferenceEvidence(stored);
  assert.equal(session.state,observed.card.state);
  assert.equal(session.issue?.summary,observed.card.issue);
  assert.equal(session.turns.length,expect==="verified"?1:0);
  assert.equal(stored.prepare("SELECT count(*) n FROM outbox").get().n,0);
  stored.close();
  console.log("PASS identical CLI preview and live card, rule IDs, exact original, one dispatch",expect);
};

if(require.main===module){
  const app=resolve(process.argv[2]);
  for(const [sopBody,expect] of [[null,"verified"],["ABC123","verified"],["OPS-401","verified"],["ABC-123","verified"],
      ["ops-402","verified"],["ＡＢＣ－１２３","verified"],["%41BC-123","verified"]]){
    const entry={route:"manual",gap:{kind:"verbatim",route:"manual"},question:sample.questions.manual,
      index:0,term:"工單延遲",sopBody,expect};
    const result=spawnSync(process.execPath,["tests/native-opencode/fixture.cjs","--company",app],{
      env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry),ADE_INSPECT_PARITY:"1"},
      encoding:"utf8",timeout:210000,maxBuffer:16e6});
    assert.equal(result.status,0,result.stderr.slice(-1600));
    assert.match(result.stdout,/PASS profile unchanged, OpenCode and MCP workers stopped/);
    console.log(sopBody??"current only",result.stdout.split("\n").find(line=>line.startsWith("PASS identical")));
  }
}
