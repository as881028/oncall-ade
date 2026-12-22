const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=process.argv[2],out=fs.mkdtempSync('/tmp/ade-journey-boundaries-'),rows=[];
for(const [route,terms] of [['monitor',['token=SYNTHETIC_MONITOR_VALUE','user@example.invalid','token 機密短語']],['comparison',['比較 OPS-401 和 OPS-402；authorization: Bearer a','比較 OPS-401 和 OPS-499；token 更新失敗']]])for(const [index,term] of terms.entries()){
 const r=spawnSync(process.execPath,['tests/native-opencode/fixture.cjs','--company',path.resolve(binary)],{env:{...process.env,ADE_JOURNEY_BOUNDARY:'1',ADE_ENTRY_ACCEPTANCE:JSON.stringify({route,index,term})},encoding:'utf8',maxBuffer:16e6,timeout:150000});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,route+'-'+index+'.log'),log);
 const m=log.match(/^ENTRY_RESULT=(.+)$/m);const row=m?JSON.parse(m[1]):{route,index,status:'HARNESS_ERROR'};
 if(r.status!==0 || !log.includes('PASS profile unchanged, OpenCode and MCP workers stopped'))row.status='FAIL';rows.push(row);console.log(JSON.stringify(row));
}fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;
