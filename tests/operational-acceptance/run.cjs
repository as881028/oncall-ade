// Independent acceptance gate. Never rewrites failures as expected success.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const binary=process.argv[2];
if(!binary) throw Error('Usage: node tests/operational-acceptance/run.cjs /absolute/path/to/oncall-ade');
const terms=['Azure token 更新失敗','API key 輪替','authorization 設定錯誤','Kubernetes Secret 已過期'];
const results=[];
const out=fs.mkdtempSync('/tmp/ade-terminology-results-');
function run(name,cmd,args,env={}) {
 const r=spawnSync(cmd,args,{env:{...process.env,...env},encoding:'utf8',maxBuffer:32e6,timeout:240000});
 const text=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,name+'.log'),text);
 for(const line of text.split('\n').filter(l=>/^(PASS|FAIL|UNVERIFIED) (protocol|dispatcher|desktop)\//.test(l))) console.log(line);
 results.push({name,exit:r.status,error:r.error?.code,log:path.join(out,name+'.log')});
 if(r.status!==0) console.log('FAIL command/'+name+' exit='+r.status);
}
run('native','cargo',['test','--manifest-path','apps/desktop/src-tauri/Cargo.toml','--offline','--locked','operational_acceptance','--','--ignored','--nocapture']);
for(let i=0;i<terms.length;i++) run('desktop-'+i,process.execPath,['tests/native-opencode/fixture.cjs','--company',path.resolve(binary)],{ADE_TERMINOLOGY_ACCEPTANCE:terms[i]});
for(const entry of ['manual-ticket live answer','followup/retry live answer','general-QA live answer','standalone-SOP live answer','comparison live answer','monitor terminology','personal terminology','feedback-specific envelope']) console.log('UNVERIFIED '+entry);
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
console.log('Results: '+out);
process.exitCode=results.some(r=>r.exit!==0)?1:0;
