// Independent output audit. Builds only test instrumentation into ignored dist;
// production Rust/source checks are unchanged. Run from the repository root:
// node tests/operational-acceptance/output-prose-9718.cjs [case-name] [--require-adoption]
// Requires cached Cargo dependencies, desktop node_modules and installed OpenCode.
// At the original v2.97.18 base this exposed three benign citation rejections
// and one ambiguous-value adoption. Assert rendering/citation/value boundaries;
// report full narrative adoption separately (it is not implied by a citation).
// --require-adoption retains the stronger, currently failing integration check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const cases = [
  {name:'password-reset', term:'Password reset completed; 請核對登入恢復時間。'},
  {name:'credential-rotation', term:'Credential rotation is scheduled, 請確認服務重載與交接。'},
  {name:'bearer-expiration', term:'Bearer token expired; 請核對到期時間與重新登入流程。'},
  {name:'oauth-configuration', term:'OAuth authorization configuration needs review（請核對設定變更）。'},
  {name:'mixed-punctuation', term:'API key rotation completed — 檢查部署、重試與服務狀態！'},
  {name:'foreign-source', term:'Password reset completed; 請核對登入恢復時間。', negative:'foreign'},
  {name:'credential-value', term:'token=SYNTHETIC_OUTPUT_9718_VALUE', negative:'value'},
  {name:'ambiguous-value', term:'token 機密短語', negative:'ambiguous'},
];
const requireAdoption=process.argv.includes('--require-adoption');
const caseName=process.argv.slice(2).find(arg=>arg!=='--require-adoption');
const selected = caseName ? cases.filter(c=>c.name===caseName) : cases;
assert(selected.length, 'unknown test case');
const scratch = fs.mkdtempSync('/tmp/ade-output-prose-9718-');
const target = process.env.CARGO_TARGET_DIR || path.join(scratch,'target');
const binary = path.join(target,'debug/oncall-ade');
const records=[];
function run(file,args,options={}) {
  const r=spawnSync(file,args,{cwd:root,env:process.env,encoding:'utf8',maxBuffer:16e6,...options});
  assert(r.status===0,'test prerequisite failed: '+path.basename(file)+' ('+(r.error?.code||r.status)+')');
  return r.stdout;
}
function replaceOnce(text,from,to) {
  assert(text.includes(from) && text.indexOf(from)===text.lastIndexOf(from),'fixture anchor changed');
  return text.replace(from,to);
}
// This copy alters synthetic server responses only; the application under test
// retains its production validation, receipt, rendering and persistence paths.
const fixtureDir=path.join(scratch,'tests/native-opencode');
fs.mkdirSync(path.dirname(fixtureDir),{recursive:true});
fs.cpSync(path.join(root,'tests/native-opencode'),fixtureDir,{recursive:true});
fs.mkdirSync(path.join(scratch,'tests/operational-acceptance'));
let fixture=fs.readFileSync(path.join(fixtureDir,'fixture.cjs'),'utf8');
fixture=replaceOnce(fixture,
  "assert.equal(evidence[0],entry.gap?.kind==='foreign'?'OTHER-999 合成他案內容':id+\" \"+(entry.route===\"manual\"?entry.term:\"工單延遲\"));",
  "assert.equal(evidence[0],(entry.outputNegative==='foreign'?'OPS-499':id)+' '+entry.term,'synthetic source differs');");
fixture=replaceOnce(fixture,
  'return stream(res,JSON.stringify({conclusion:id+" ENTRY分析："+action,evidence,next:"核對部署時間"}));',
  'return stream(res,JSON.stringify({conclusion:id+" ENTRY分析；"+entry.term,evidence:[id+" "+entry.term,evidence[1]],next:"核對部署時間，確認服務恢復"}));');
fs.writeFileSync(path.join(fixtureDir,'fixture.cjs'),fixture);
let desk=fs.readFileSync(path.join(fixtureDir,'desk.cjs'),'utf8');
desk=replaceOnce(desk,'if(entry.route==="manual")text=params.arguments.id+" "+entry.term;',
  'if(entry.route==="manual")text=(entry.outputNegative==="foreign"?"OPS-499":params.arguments.id)+" "+entry.term;');
fs.writeFileSync(path.join(fixtureDir,'desk.cjs'),desk);
fs.writeFileSync(path.join(scratch,'tests/operational-acceptance/entry-host.cjs'),`
const assert=require('node:assert/strict'),fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
exports.run=async({home,run,env,workspace,started})=>{
 const entry=JSON.parse(process.env.ADE_ENTRY_ACCEPTANCE),before=started.length;
 const state=home+'/output-state',dir=state+'/company/assigned-'+workspace;
 fs.mkdirSync(dir,{recursive:true});
 const file=dir+'/investigations.sqlite',db=new DatabaseSync(file);
 db.exec('CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)');
 db.prepare('INSERT INTO workspace VALUES(1,?)').run(JSON.stringify({config:{ai:true,logs:true,auto:false,scenario:'local-quotes:0:positive',jira:'company',skill:'oncall',onboarded:true,team:'平台',feedback:false}}));db.close();
 fs.writeFileSync(home+'/workers.entry',JSON.stringify(entry));
 const output=await run({...env,ADE_TEST_HOME:state});
 const match=output.match(/ACCEPTANCE_RESULT=(\\{[^\\n]+\\})/);
 assert(match,'missing UI assertions');const result=JSON.parse(match[1]);
 assert.equal(started.length-before,1,'unexpected automatic dispatch');
 const saved=new DatabaseSync(file);
 assert.equal(saved.prepare('SELECT count(*) AS n FROM outbox').get().n,0,'writeback queued');
 const serialized=['workspace','investigations','cases','history','audit','outbox'].flatMap(t=>saved.prepare('SELECT * FROM '+t).all()).map(r=>JSON.stringify(r)).join(' ');
 if(entry.outputNegative){
  result.negativePersisted=serialized.includes(entry.term)||serialized.includes('OPS-499')||(entry.outputNegative==='ambiguous' && serialized.includes('機密短語'))||serialized.includes('SYNTHETIC_OUTPUT_9718_VALUE');
  if(result.negativePersisted){result.status='FAIL';result.persistenceStage='negative-output-persisted';}
 }
 saved.close();
 console.log('OUTPUT_RESULT='+JSON.stringify(result));
 if(result.status!=='PASS')process.exitCode=1;
};
`);
function ui(c) { return `
import {revealShiftHistory} from './testDisplayMode';
const invoke=window.__TAURI__.core.invoke;
export async function testLocalQuotes(wait,read) {
 const c=${JSON.stringify(c)},id='OPS-401',requireAdoption=${requireAdoption};let b=await read(),rawVisible=false;
 const fail=stage=>{throw Error('ACCEPTANCE_RESULT='+JSON.stringify({status:'FAIL',stage,rawVisible,adopted:!!b.cases[id]?.sessions.standard?.turns.length}));};
 for(let i=0;i<300 && b.assignments?.state!=='ready';i++){await new Promise(r=>setTimeout(r,100));b=await read();}
 await revealShiftHistory(wait);
 const card='.msg[data-current][data-case="'+id+'"]';
 await wait(()=>!!document.querySelector(card)?.getClientRects().length);
 document.querySelector(card+' .shiftEntry')?.click();
 await wait(()=>!!document.querySelector('[data-investigate="'+id+'"]:enabled'));
 document.querySelector('[data-investigate="'+id+'"]:enabled').click();
 let generation=0;
 for(let i=0;i<450;i++){b=await read();const s=b.cases[id]?.sessions.standard;if(s && ['done','received','blocked'].includes(s.state)){generation=s.generation;break;}await new Promise(r=>setTimeout(r,100));}
 if(!generation)return fail('no-terminal-investigation');
 const r=await invoke('opencode_final_text',{id,generation});
 const expected=id+' '+c.term;
 if(!r.parts?.join('').includes(c.term))return fail('received-output-lost');
 await wait(()=>Array.from(document.querySelectorAll(card+' [data-opencode-final-text]')).some(el=>el.textContent===r.parts.join('')));
 rawVisible=true;
 if(!r.parts.join('').includes('確認服務恢復'))return fail('next-step-lost');
 const exact=r.verified_quotes.some(q=>q.text===expected && q.source_order>0);
 if(c.negative && exact)return fail('negative-citation-adopted');
 if(!c.negative && !exact)return fail('benign-exact-citation-rejected');
 if(!c.negative)await wait(()=>Array.from(document.querySelectorAll(card+' [data-verified-current-quotes] blockquote')).some(el=>el.textContent===expected));
 if(c.negative && b.cases[id].sessions.standard.turns.length)return fail('negative-result-promoted');
 if(!c.negative && requireAdoption && !b.cases[id].sessions.standard.turns.length)return fail('benign-narrative-unadopted');
 for(const [other,g] of [[id,generation+1],['OPS-402',generation]]){
  const wrong=await invoke('opencode_final_text',{id:other,generation:g});
  if(wrong.parts!==null || wrong.verified_quotes.length)return fail('receipt-scope-leak');
 }
 if(document.querySelector(card+' [data-opencode-final-text] a,'+card+' [data-opencode-final-text] script'))return fail('active-output');
 const issue=b.cases[id].sessions.standard.issue?.text||'';
 const codes=['PRIVACY_REJECTED','SCOPE_REJECTED','FORMAT_UNSUPPORTED','REJECTED'].filter(code=>issue.split(/[^A-Z_]+/).includes(code));
 if(c.negative==='foreign' && !issue.includes('來源待核對'))return fail('foreign-source-reason-imprecise');
 throw Error('ACCEPTANCE_RESULT='+JSON.stringify({status:'PASS',stage:'rendered-output-and-citation-controls',rawVisible,adopted:b.cases[id].sessions.standard.turns.length>0,codes}));
}`; }
(async()=>{
 const esbuild=require(path.join(root,'apps/desktop/node_modules/esbuild'));
 for(const c of selected){
  await esbuild.build({absWorkingDir:path.join(root,'apps/desktop'),entryPoints:['src/main.tsx'],bundle:true,minify:true,outfile:'dist/app.js',plugins:[{name:'output-prose-test-only',setup(build){build.onLoad({filter:/[/\\]testLocalQuotes\.ts$/},()=>({contents:ui(c),loader:'ts',resolveDir:path.join(root,'apps/desktop/src')}));}}]});
  fs.copyFileSync(path.join(root,'apps/desktop/index.html'),path.join(root,'apps/desktop/dist/index.html'));
  fs.copyFileSync(path.join(root,'apps/desktop/src-tauri/icons/32x32.png'),path.join(root,'apps/desktop/dist/icon.png'));
  run('cargo',['build','--offline','--locked','--manifest-path','apps/desktop/src-tauri/Cargo.toml'],{env:{...process.env,CARGO_TARGET_DIR:target}});
  const entry={route:'manual',term:c.term,index:0,outputNegative:c.negative};
  const r=spawnSync(process.execPath,[path.join(fixtureDir,'fixture.cjs'),'--company',binary],{cwd:root,env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry)},encoding:'utf8',maxBuffer:16e6,timeout:240000});
  const text=(r.stdout||'')+(r.stderr||'');
  // Deliberately never persist subprocess logs or quoted values. Only fixed
  // stages/codes and outcome booleans survive this synthetic audit.
  const match=text.match(/^OUTPUT_RESULT=(.+)$/m);
  const result=match?JSON.parse(match[1]):{status:'HARNESS_ERROR',stage:r.error?.code||'missing-result',hints:[...new Set(text.match(/ERR_[A-Z_]+|ENOENT|missing UI assertions|synthetic source differs|wrong analysis worker|entry question lost terminology|model request continued after cancellation|missing ticket evidence|command failed|no-terminal-investigation|benign-exact-citation-rejected|received-output-lost/g)||[])]};
  const cleanup=text.includes('PASS profile unchanged, OpenCode and MCP workers stopped');
  const valueLogged=c.negative && (text.includes('SYNTHETIC_OUTPUT_9718_VALUE')||text.includes('機密短語'));
  if(valueLogged){result.status='FAIL';result.logStage='negative-value-logged';}
  if(!cleanup || r.status!==(result.status==='PASS'?0:1))result.status='HARNESS_ERROR';
  const record={name:c.name,...result,cleanup,exit:r.status};records.push(record);console.log(JSON.stringify(record));
 }
 // Restore ordinary generated frontend assets after the instrumented runs.
 await esbuild.build({absWorkingDir:path.join(root,'apps/desktop'),entryPoints:['src/main.tsx'],bundle:true,minify:true,outfile:'dist/app.js'});
 run('cargo',['build','--offline','--locked','--manifest-path','apps/desktop/src-tauri/Cargo.toml'],{env:{...process.env,CARGO_TARGET_DIR:target}});
 fs.writeFileSync(path.join(scratch,'results.json'),JSON.stringify(records,null,2));
 console.log('Results: '+path.join(scratch,'results.json'));
 process.exitCode=records.some(r=>r.status!=='PASS')?1:0;
})().catch(e=>{console.error(e.message);process.exitCode=1;});
