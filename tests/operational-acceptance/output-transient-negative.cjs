// The structured acceptance still fails for these unverified conclusions.
// The raw reply has an independent receipt and must not prompt a resend.
const assert=require('node:assert/strict'),path=require('node:path');
const samples={assignment:'token=SYNTHETIC_OUTPUT_VALUE',ambiguous:'token 機密短語',foreign:'OPS-499 授權設定需要檢查',encoded:'%74oken=SYNTHETIC_OUTPUT_VALUE',tail:'token rotation failed；value: SYNTHETIC_OUTPUT_VALUE'};
if(process.env.ADE_OUTPUT_REPLY_NEGATIVE) {
 const payload=samples[process.env.ADE_OUTPUT_REPLY_NEGATIVE];assert(payload);
 const company=require('../native-opencode/company.cjs'),analysis=company.analysis;
 company.analysis=(...args)=>{const result=analysis(...args);return result?{...result,conclusion:payload}:result;};
 const host=require('./entry-host.cjs'),original=host.run;
 host.run=async ctx=>{
  let desktop;await original({...ctx,run:async env=>{desktop=await ctx.run(env);return desktop;}});
  const result=JSON.parse(desktop.match(/ACCEPTANCE_RESULT=(\{[^\n]+\})/)[1]);
  assert.equal(result.status,'FAIL');assert.equal(result.stage,'reply');assert.equal(result.reason,'rejected-or-incomplete');
  assert.equal(ctx.exports.entryGenerations,1,'output was not tested after model dispatch');
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(ctx.home+'/entry-state/company/assigned-'+ctx.workspace+'/investigations.sqlite');
  const serialized=['workspace','investigations','cases','history','audit','outbox'].flatMap(t=>db.prepare('SELECT * FROM '+t).all()).map(JSON.stringify).join('\n');
  for(const marker of [payload,'SYNTHETIC_OUTPUT_VALUE','機密短語','OPS-499'])assert(!serialized.includes(marker),'rejected output persisted');
  const state=JSON.parse(db.prepare('SELECT data FROM workspace WHERE id=1').get().data),message=state.agent.messages.at(-1);
  assert.equal(message.retry??null,null,'received text must not request a retry');
  const {receipt}=require('../../apps/desktop/src/testVerbatimFinal.json');
  assert([receipt,'已收到 OpenCode 回覆。原文保存在本機，未列為證據。'].includes(message.text),'unexpected analysis note');
  assert.deepEqual(message.evidence,[]);assert.equal(message.advice??null,null);
  const archived=JSON.parse(db.prepare('SELECT body FROM opencode_replies WHERE k=?').get('agent-'+message.number).body);
  assert.equal(archived.reply.text,JSON.stringify({conclusion:payload,evidence:[],gaps:[],next:'核對部署時間'}),'original output changed');
  assert.equal(db.prepare('SELECT count(*) AS n FROM outbox').get().n,0);db.close();
  process.exitCode=0;console.log('OUTPUT_NEGATIVE=PASS original saved locally without adoption, retry or outbox');
 };
} else {
 const {spawnSync}=require('node:child_process'),binary=path.resolve(process.argv[2]);let passed=0,failed=0;
 for(const name of Object.keys(samples)) {
  const r=spawnSync(process.execPath,['-r',__filename,'tests/native-opencode/fixture.cjs','--company',binary],{env:{...process.env,ADE_OUTPUT_REPLY_NEGATIVE:name,ADE_ENTRY_ACCEPTANCE:JSON.stringify({route:'general',index:1,term:'OAuth access token 自動更新失敗',independent:true})},encoding:'utf8',maxBuffer:16e6,timeout:150000});
  const output=(r.stdout||'')+(r.stderr||''),ok=r.status===0&&output.includes('OUTPUT_NEGATIVE=PASS')&&output.includes('PASS profile unchanged, OpenCode and MCP workers stopped');
  if(ok)passed++;else failed++;
  console.log(JSON.stringify({negative:name,status:ok?'PASS':'FAIL'}));if(!ok)console.error(output);
 }
 console.log(JSON.stringify({passed,failed}));process.exitCode=failed?1:0;
}
