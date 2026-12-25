// Existing follow/retry/general only. Real desktop commands, unchanged initial
// answer assertions, synthetic fixture, isolated local reply storage and real restart.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),target=process.env.CARGO_TARGET_DIR;
assert(target,'isolated CARGO_TARGET_DIR required');
const binary=path.join(target,'debug/oncall-ade');
const scratch=fs.mkdtempSync('/tmp/ade-transient-lifecycle-');
const fixtureDir=path.join(scratch,'tests/native-opencode');
fs.cpSync(path.join(root,'tests/native-opencode'),fixtureDir,{recursive:true});
fs.mkdirSync(path.join(scratch,'tests/operational-acceptance'));
fs.writeFileSync(path.join(scratch,'tests/operational-acceptance/entry-host.cjs'),'module.exports=require('+JSON.stringify(path.join(__dirname,'entry-host.cjs'))+');');
const fixturePath=path.join(fixtureDir,'fixture.cjs');
let fixture=fs.readFileSync(fixturePath,'utf8');
const originalFollow='if(entry.route==="follow" && JSON.stringify(messages[index]).includes("；"+entry.term))assert(messages.slice(0,index).some(m=>m.role==="assistant" && JSON.stringify(m.content).includes("ENTRY分析")),"follow-up lost its original session");';
assert.equal(fixture.split(originalFollow).length,2,'follow fixture anchor changed');
// First follow uses the original verified continuation. Later requests MUST
// start fresh: the intervening transient narratives cannot authorize resume.
fixture='let lifecycleFollow=0;\n'+fixture.replace(originalFollow,'if(entry.route==="follow" && JSON.stringify(messages[index]).includes("；"+entry.term)){lifecycleFollow++;assert.equal(messages.slice(0,index).some(m=>m.role==="assistant" && JSON.stringify(m.content).includes("ENTRY分析")),lifecycleFollow===1,"wrong verified/unverified continuation lifetime");}');
fs.writeFileSync(fixturePath,fixture);

const esbuild=require(path.join(root,'apps/desktop/node_modules/esbuild'));
const extra=`
      const first=await read(),firstNumber=first.agent.messages.at(-1)!.number;
      const firstGeneration=first.cases[id]?.sessions.standard?.generation;
      const invoke=window.__TAURI__.core.invoke;
      const receipt=(b:Board,n:number)=>{
        const m=b.agent.messages.find(m=>m.number===n);
        if(!m || m.text.includes("ENTRY分析") || m.text!==${JSON.stringify(require("../../apps/desktop/src/testVerbatimFinal.json").receipt)} || m.evidence.length || m.advice)throw Error("stale-reply-restored");
      };
      await invoke("action",{op:"chat_model",id:"",value:"platform"});
      receipt(await read(),firstNumber);
      await invoke("action",{op:"chat_model",id:"",value:"opencode"});
      receipt(await read(),firstNumber);
      await answer(base+"；"+term);
      const second=await read(),secondNumber=second.agent.messages.at(-1)!.number;
      if(secondNumber<=firstNumber)throw Error("new-request-not-observed");
      if(route==="follow" && !(second.cases[id].sessions.standard.generation>firstGeneration!))throw Error("new-source-generation-missing");
      receipt(second,firstNumber);
      await invoke("native_check",{path:null});
      receipt(await read(),secondNumber);
      await answer(base+"；"+term);
      const third=await read();
      if(third.agent.messages.at(-1)!.number<=secondNumber)throw Error("new-runtime-response-missing");
      receipt(third,firstNumber);receipt(third,secondNumber);
`;
const source=fs.readFileSync(path.join(root,'apps/desktop/src/testEntryAcceptance.ts'),'utf8');
const anchor='      await answer(base+"；"+term);';
assert.equal(source.split(anchor).length,2,'test anchor changed');
async function build(instrumented) {
 await esbuild.build({absWorkingDir:path.join(root,'apps/desktop'),entryPoints:['src/main.tsx'],bundle:true,minify:true,outfile:'dist/app.js',plugins:instrumented?[{name:'transient-lifecycle-test',setup(b){b.onLoad({filter:/[/\\]testEntryAcceptance\.ts$/},()=>({contents:source.replace(anchor,anchor+extra),loader:'ts',resolveDir:path.join(root,'apps/desktop/src')}));}}]:[]});
 const r=spawnSync('cargo',['build','--manifest-path','apps/desktop/src-tauri/Cargo.toml'],{cwd:root,env:process.env,encoding:'utf8',maxBuffer:16e6});
 assert.equal(r.status,0,'desktop build failed');
}
(async()=>{
 const rows=[];
 try {
  await build(true);
  for(const route of ['follow','retry','general']) {
   const r=spawnSync(process.execPath,['-r',path.join(__dirname,'output-transient-reply.cjs'),fixturePath,'--company',binary],{cwd:root,env:{...process.env,ADE_OUTPUT_REPLY_AUDIT:'1',ADE_ENTRY_ACCEPTANCE:JSON.stringify({route,index:1,term:'OAuth access token 自動更新失敗',independent:true})},encoding:'utf8',maxBuffer:16e6,timeout:240000});
   const output=(r.stdout||'')+(r.stderr||''),match=output.match(/^ENTRY_RESULT=(.+)$/m),result=match?JSON.parse(match[1]):{};
   const ok=r.status===0&&result.status==='PASS'&&result.testedTurnsObserved===3&&output.includes('OUTPUT_AUDIT=PASS')&&output.includes('PASS profile unchanged, OpenCode and MCP workers stopped');
   rows.push({route,status:ok?'PASS':'FAIL',modelTurns:result.modelTurnsObserved,testedTurns:result.testedTurnsObserved,stage:result.stage});
   console.log(JSON.stringify(rows.at(-1)));if(!ok)console.error(output);
  }
 } finally {await build(false);}
 console.log(JSON.stringify({passed:rows.filter(r=>r.status==='PASS').length,failed:rows.filter(r=>r.status!=='PASS').length}));
 process.exitCode=rows.some(r=>r.status!=='PASS')?1:0;
})().catch(e=>{console.error(e.message);process.exitCode=1;});
