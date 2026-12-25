// Independent output audit. Reuses the original entry UI assertions unchanged,
// then checks durable boundaries and a fresh desktop process before cleanup.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
if(process.env.ADE_OUTPUT_REPLY_AUDIT) {
 if(process.env.ADE_OUTPUT_REPLY_NOVEL) {
  const company=require('../native-opencode/company.cjs'),analysis=company.analysis;
  company.analysis=(...args)=>{const r=analysis(...args);return r?{...r,conclusion:r.conclusion+'；附註，password scheduled rotation needs review。token 背景更新排程尚未完成。'}:r;};
 }
 const host=require('./entry-host.cjs'),original=host.run;
 host.run=async ctx=>{
  let launch;const run=ctx.run;
  await original({...ctx,run:async env=>{launch=env;return run(env);}});
  assert(!process.exitCode,'original visible-answer assertions failed');
  const entry=JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE);
  const file=ctx.home+'/entry-state/company/assigned-'+ctx.workspace+'/investigations.sqlite';
  const db=new DatabaseSync(file);
  const tables=['workspace','investigations','cases','history','audit','outbox'];
  const serialized=tables.flatMap(t=>db.prepare('SELECT * FROM '+t).all()).map(JSON.stringify).join('\n');
  const follow=entry.route==='follow';
  if(!follow)assert(!serialized.includes(entry.term),'unverified reply/question persisted');
  assert(!serialized.includes('scheduled rotation needs review'),'novel prose persisted');
  assert(!serialized.includes('local_replies'),'transient capability serialized');
  const {receipt}=require('../../apps/desktop/src/testVerbatimFinal.json');
  assert.equal(db.prepare('SELECT count(*) AS n FROM outbox').get().n,0);
  const state=JSON.parse(db.prepare('SELECT data FROM workspace WHERE id=1').get().data);
  const message=state.agent.messages.at(-1);
  const key=follow?'ticket-OPS-401':'agent-'+message.number;
  const archived=JSON.parse(db.prepare('SELECT body FROM opencode_replies WHERE k=?').get(key).body);
  const answer=JSON.parse(archived.reply.text);
  assert(answer.conclusion.includes(entry.term),'original answer missing from local reply');
  if(process.env.ADE_OUTPUT_REPLY_NOVEL && entry.route!=='follow')
    assert(answer.conclusion.includes('scheduled rotation needs review'),'novel prose missing from local reply');
  assert.equal(answer.next,'核對部署時間');
  assert.equal(message.retry??null,null);
  if(follow) {
   // Both current sources are quoted on the follow-up. The verified
   // conclusion can contain the term, the question still stays transient.
   const c=JSON.parse(db.prepare('SELECT body FROM cases WHERE id=?').get('OPS-401').body);
   const session=c.sessions.standard,turn=session.turns.at(-1);
   assert.equal(session.state,'done');assert.equal(session.turns.length,2);
   assert.equal(turn.chat_message,message.number);
   assert.equal(turn.answer,answer.conclusion);
   assert.equal(message.text,answer.conclusion);
   assert.deepEqual(turn.provenance.map(p=>p.quote),['OPS-401 工單延遲','OPS-401 監控 231ms']);
   assert.deepEqual(turn.evidence,message.evidence);
   assert(!serialized.replaceAll(answer.conclusion,'').includes(entry.term),'question leaked outside verified answer');
  } else {
   assert.equal(message.text,receipt);
   assert.equal(message.advice??null,null);assert.deepEqual(message.evidence,[]);
  }
  state.config.scenario=(entry.route==='follow'?'local-input-restart:':'local-question-restart:')+entry.route+':1';
  db.prepare('UPDATE workspace SET data=? WHERE id=1').run(JSON.stringify(state));db.close();
  const calls=ctx.started.length+(ctx.exports.entryGenerations||0),reopened=await run(launch);
  assert(reopened.includes('"stage":"restart-cleared"')&&reopened.includes('"status":"PASS"')&&reopened.includes('"answerRestored":true'),'fresh desktop restart failed');
  assert.equal(ctx.started.length+(ctx.exports.entryGenerations||0),calls,'restart generated model request');
  console.log('OUTPUT_AUDIT=PASS local original restored, adoption checked, no outbox or restart generation');
 };
} else {
 const {spawnSync}=require('node:child_process');
 const binary=path.resolve(process.argv[2]);
 const terms=['OAuth access token 自動更新失敗','database password 輪替作業需要核對','Authorization header 設定需要檢查','Kubernetes Secret 掛載更新未生效','API key 到期通知未觸發'];
 const routes=process.argv[3]?[process.argv[3]]:['follow','retry','general'];
 let passed=0,failed=0;
 for(const route of routes)for(const term of (process.argv[4]==='novel'?terms.slice(0,1):terms)) {
  const r=spawnSync(process.execPath,['-r',__filename,'tests/native-opencode/fixture.cjs','--company',binary],{env:{...process.env,ADE_OUTPUT_REPLY_AUDIT:'1',ADE_OUTPUT_REPLY_NOVEL:process.argv[4]==='novel'?'1':'',ADE_ENTRY_ACCEPTANCE:JSON.stringify({route,index:1,term,independent:true})},encoding:'utf8',maxBuffer:16e6,timeout:150000});
  const output=(r.stdout||'')+(r.stderr||'');
  const ok=r.status===0&&output.includes('OUTPUT_AUDIT=PASS')&&output.includes('PASS profile unchanged, OpenCode and MCP workers stopped');
  if(ok)passed++;else failed++;
  console.log(JSON.stringify({route,termIndex:terms.indexOf(term)+1,status:ok?'PASS':'FAIL',visible:output.includes('"stage":"visible-answer"'),restart:output.includes('OUTPUT_AUDIT=PASS')}));
  if(!ok)console.error(output);
 }
 console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
}
