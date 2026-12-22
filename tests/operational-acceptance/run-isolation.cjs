// Bounded current-UI audit, not a claim that this serialized route dispatches
// two simultaneous case models. Each result preserves observed scheduling.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const binary=path.resolve(process.argv[2]),count=Number(process.argv[3]||2);
if(!Number.isInteger(count)||count<1||count>5)throw Error('repetitions must be 1..5');
const out=fs.mkdtempSync('/tmp/ade-isolation-audit-'),rows=[];
for(let i=0;i<count;i++){
 const command=[process.execPath,'tests/operational-acceptance/desktop-entries.cjs',binary,'manual','0'];
 const r=spawnSync(command[0],command.slice(1),{env:{...process.env,ADE_RUN_ISOLATION:'1'},encoding:'utf8',maxBuffer:16e6,timeout:180000});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(path.join(out,i+'.log'),log);
 const dir=log.match(/Results: (\/tmp\/[^\s]+)/)?.[1];const observed=dir?JSON.parse(fs.readFileSync(path.join(dir,'results.json'),'utf8')):[];
 const row={repeat:i+1,status:r.status===0&&observed.length===1&&observed[0].status==='PASS'?'PASS':'FAIL',command,exit:r.status,artifact:dir,observed:observed[0]};rows.push(row);console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log('Results: '+out);process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;
