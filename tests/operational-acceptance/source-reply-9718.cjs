// Extra source-reply generalization probes; the independent 48-case matrix stays unchanged.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=path.resolve(process.argv[2]),out=fs.mkdtempSync('/tmp/ade-source-reply-'),rows=[];
for(const route of ['monitor','feedback'])for(const [index,term] of ['API keys 批次撤銷作業已完成','database password rotation failed during deployment'].entries()) {
 const entry={route,index:1,term,independent:true};
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',binary],{env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(entry)},encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,route+'-'+index+'.log'),log);
 const match=log.match(/^ENTRY_RESULT=(.+)$/m),row=match?JSON.parse(match[1]):{status:'HARNESS_ERROR'};
 if(r.status!==0 || !log.includes('PASS profile unchanged, OpenCode and MCP workers stopped'))row.status='FAIL';
 rows.push({...row,route,term,exit:r.status});console.log(JSON.stringify(rows.at(-1)));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);
process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;
