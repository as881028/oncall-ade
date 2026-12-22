const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=process.argv[2];if(!binary)throw Error('Usage: node tests/operational-acceptance/desktop-entries.cjs APP_BINARY [route] [index]');
const terms=['服務版本需要核對','Azure token 更新失敗','API key 輪替','authorization 設定錯誤','Kubernetes Secret 已過期'];
const routes=process.argv[3] && process.argv[3]!=="all"?[process.argv[3]]:['manual','follow','retry','general','sop','comparison','monitor','personal','feedback'];
const indices=process.argv[4]!==undefined?[Number(process.argv[4])]:terms.map((_,i)=>i);
const out=fs.mkdtempSync('/tmp/ade-entry-results-'),rows=[];
for(const route of routes)for(const index of indices){
 const term=terms[index],name=route+'-'+index;
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',path.resolve(binary)],{env:{...process.env,ADE_ENTRY_ACCEPTANCE:JSON.stringify({route,index,term})},encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const text=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,name+'.log'),text);
 const match=text.match(/^ENTRY_RESULT=(.+)$/m);
 const result=match?JSON.parse(match[1]):{route,index,status:'HARNESS_ERROR',stage:'fixture',exit:r.status,error:r.error?.code};
 if(match && (r.status!==(result.status==='PASS'?0:1) || !text.includes('PASS profile unchanged, OpenCode and MCP workers stopped'))) {
  result.status='HARNESS_ERROR';result.stage='fixture-cleanup';result.exit=r.status;
 }
 rows.push(result);console.log(JSON.stringify(result));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);
process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;
