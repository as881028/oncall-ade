const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=process.argv[2];if(!binary)throw Error('APP_BINARY required');
const terms=['服務版本需要核對','Azure token 更新失敗','API key 輪替','authorization 設定錯誤','Kubernetes Secret 已過期'];
const cases=terms.map((term,index)=>({route:'manual',term,index,quoteCase:'positive'})).concat([
 {route:'manual',term:'token=SYNTHETIC_QUOTE_VALUE',index:1,quoteCase:'sensitive'},
 {route:'manual',term:'OPS-402 狀態',index:1,quoteCase:'foreign'},
 {route:'manual',term:terms[1],index:1,quoteCase:'rewritten'},
 {route:'manual',term:'token=SYNTHETIC_QUOTE_VALUE 正常',index:1,quoteCase:'substring'}]);
const out=fs.mkdtempSync('/tmp/ade-persistent-evidence-results-'),results=[];
for(const [i,c] of cases.entries()) {
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',path.resolve(binary)],{env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify(c),ADE_LOCAL_QUOTE_ACCEPTANCE:'1',ADE_PERSISTENT_EVIDENCE:'1'},encoding:'utf8',maxBuffer:16e6,timeout:240000});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,i+'.log'),log);
 const ok=r.status===0 && log.includes('"status":"PASS"') && log.includes('PASS profile unchanged, OpenCode and MCP workers stopped') && log.includes(c.quoteCase==='positive'?'PASS historical evidence retained; fresh-process live receipt cleared':'PASS local quote absent from persisted data');
 const result={index:c.index,kind:c.quoteCase,status:ok?'PASS':'FAIL',exit:r.status};results.push(result);console.log(JSON.stringify(result));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log('Results: '+out);process.exitCode=results.some(r=>r.status!=='PASS')?1:0;
