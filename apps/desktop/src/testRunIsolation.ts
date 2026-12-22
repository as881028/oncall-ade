import type {Board} from './main';
import {revealShiftHistory} from './testDisplayMode';
export async function testRunIsolation(_wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,enter:(el:HTMLInputElement|HTMLTextAreaElement,v:string)=>void){
 let stage='initial',visits=0;const wait=async(f:()=>boolean)=>{for(const end=Date.now()+10000;Date.now()<end;){if(f())return;await new Promise(r=>setTimeout(r,50));}throw Error('UI wait: '+stage+' '+JSON.stringify(Array.from(document.querySelectorAll('.msg[data-current]')).map(e=>({line:e.getAttribute('data-line'),id:e.getAttribute('data-case'),visible:!!e.getClientRects().length,preview:!!e.querySelector('.shiftEntry'),final:!!e.querySelector('[data-opencode-final]')}))));};
 const invoke=window.__TAURI__.core.invoke,ids=['OPS-401','OPS-402'];const checkpoints:string[]=[];
 const pause=(n:number)=>new Promise(r=>setTimeout(r,n));
 const card=(id:string)=>'.msg[data-current][data-case="'+id+'"]';
 async function until(f:(b:Board)=>boolean){for(const end=Date.now()+30000;Date.now()<end;){const b=await read();if(f(b))return b;await pause(50);}throw Error('isolation wait timed out: '+stage);}
 async function show(id:string){
  visits++;stage='history '+id;await revealShiftHistory(wait);
  const b=await read(),session=b.cases[id].sessions.standard;
  const expected=await receipt(id,session.generation);
  stage='actionable card '+id+' visit '+visits+' state '+session.state;
  await wait(()=>{
   const root=document.querySelector(card(id));if(!root?.getClientRects().length)return false;
   if(root.querySelector('.shiftEntry'))return true;
   if(session.state==='cancelled')return !!root.querySelector('[data-opencode-final-empty]')&&!root.querySelector('[data-opencode-final-text]');
   if(session.state==='running')return !!root.querySelector('[data-opencode-progress][data-progress-finished="false"]');
   return !!expected.parts?.length && root.querySelector('[data-opencode-final-text]')?.textContent===expected.parts.join('');
  });
  const button=document.querySelector<HTMLButtonElement>(card(id)+' .shiftEntry');if(button)button.click();
  stage='expanded '+id+' visit '+visits;await pause(150);
  await wait(()=>!document.querySelector(card(id)+' .shiftEntry')&&!!document.querySelector('[data-opencode-final="'+id+'"]'));
 }

 async function receipt(id:string,generation:number){return invoke<any>('opencode_final_text',{id,generation});}
 async function clickStart(id:string){stage='start '+id;await show(id);await wait(()=>!!document.querySelector('[data-investigate="'+id+'"]:enabled'));document.querySelector<HTMLButtonElement>('[data-investigate="'+id+'"]:enabled')!.click();}
 function cancel(id:string){const b=Array.from(document.querySelectorAll<HTMLButtonElement>(card(id)+' button')).find(b=>b.textContent?.trim()==='取消調查');if(!b)throw Error('cancel not reachable');b.click();}
 await invoke('safe_diagnostics',{enabled:true});
 stage='initial-done';const first=await until(b=>ids.every(id=>b.cases[id]?.sessions.standard?.state==='done'));
 const gens=ids.map(id=>first.cases[id].sessions.standard.generation);
 for(const id of [ids[0],ids[1],ids[0],ids[1]])await show(id);
 for(const [i,id] of ids.entries()){
  const s=first.cases[id].sessions.standard,t=s.turns.at(-1)!;if(!t.answer.includes(id+' 合成回合1')||!t.evidence.some(e=>e.includes(id+' 合成來源回合1'))||t.evidence.some(e=>e.includes(ids[1-i])))throw Error('initial case evidence mismatch');
  const v=await receipt(id,gens[i]);if(!v.parts?.join('').includes(id+' 合成回合1')||!v.progress?.finished)throw Error('initial receipt mismatch');
  await show(id);await wait(()=>!!document.querySelector('[data-opencode-final="'+id+'"] [data-opencode-final-text]')?.textContent?.includes(id+' 合成回合1'));
 }
 checkpoints.push('two authorized cases, queued completion and rapid reselect');
 stage='second-start';await clickStart(ids[0]);const old=await until(b=>b.cases[ids[0]].sessions.standard.state==='running');const oldGen=old.cases[ids[0]].sessions.standard.generation;
 let observed=false;for(let n=0;n<100;n++){const v=await receipt(ids[0],oldGen);if(v.progress?.tools?.some((t:any)=>t.category==='read_only_tool'&&t.transport_completed>=2)){observed=true;break;}await pause(50);}if(!observed)throw Error('delayed completed tools not observed before cancel');
 stage='cancel';await show(ids[1]);await show(ids[0]);cancel(ids[0]);await until(b=>b.cases[ids[0]].sessions.standard.state==='cancelled');
 await clickStart(ids[0]);const fresh=await until(b=>b.cases[ids[0]].sessions.standard.state==='done'&&b.cases[ids[0]].sessions.standard.generation>oldGen);const newGen=fresh.cases[ids[0]].sessions.standard.generation;
 await pause(6500);
 const after=await read(),turn=after.cases[ids[0]].sessions.standard.turns.at(-1)!;
 if(!turn.evidence.some(e=>e.includes(ids[0]+' 合成來源回合3'))||turn.evidence.some(e=>e.includes('合成來源回合2'))||!turn.answer.includes('合成回合3')||turn.answer.includes('合成回合2')||after.cases[ids[1]].sessions.standard.generation!==gens[1])throw Error('late result overwrote current case');
 const obsolete=await receipt(ids[0],oldGen),current=await receipt(ids[0],newGen);if(obsolete.parts!==null||obsolete.progress!==null||!current.parts?.join('').includes('合成回合3')||!current.progress?.finished)throw Error('late receipt/progress leaked');
 await wait(()=>!!document.querySelector('[data-opencode-final="OPS-401"] [data-opencode-final-text]')?.textContent?.includes('合成回合3'));
 checkpoints.push('cancel, immediate same-case rerun, late old response rejected');
 stage='comparison';document.querySelector<HTMLButtonElement>('.leaveCase')?.click();const question='比較 OPS-401 和 OPS-402 的延遲原因及影響';const input=document.querySelector<HTMLInputElement>('.composer input')!;enter(input,question);
 await wait(()=>input.value===question&&!!document.querySelector('.composer button[aria-label="送出追問"]:enabled'));document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled')!.click();
 const compared=await until(b=>!b.model.question&&!!b.agent.messages.at(-1)?.text.includes('合成比較完成'));
 const m=compared.agent.messages.at(-1)!;await wait(()=>!!document.querySelector('.msg[data-line="agent-'+m.number+'"]')?.textContent?.includes('合成比較完成'));
 const proof='.msg[data-line="agent-'+m.number+'"] details.proofList';await wait(()=>!!document.querySelector(proof));const detail=document.querySelector<HTMLDetailsElement>(proof)!;if(!detail.open)detail.querySelector<HTMLElement>('summary')!.click();await wait(()=>ids.every(id=>Array.from(document.querySelectorAll(proof+' .proofRow')).some(row=>!!row.getClientRects().length&&row.textContent?.includes(id))));
 if(compared.cases[ids[0]].sessions.standard.generation!==newGen||compared.cases[ids[1]].sessions.standard.generation!==gens[1])throw Error('comparison replaced case session');
 if(!(await receipt(ids[0],newGen)).parts?.join('').includes('合成回合3'))throw Error('comparison replaced ticket receipt');
 checkpoints.push('comparison kept independent case sessions');
 const diag=await invoke<any>('safe_diagnostics',{enabled:null});if(diag.runs.length<2||new Set(diag.runs.map((r:any)=>r.run_id)).size!==diag.runs.length||/OPS-40[12]|合成回合|合成來源|http/.test(JSON.stringify(diag)))throw Error('anonymous diagnostic isolation mismatch');
 const diagnosticRuns=diag.runs.length;await invoke('safe_diagnostics',{enabled:false});if((await invoke<any>('safe_diagnostics',{enabled:null})).runs.length)throw Error('diagnostic disable did not clear');
 checkpoints.push('anonymous diagnostic IDs unique; no case/source text; disable clears');
 throw Error('ACCEPTANCE_RESULT='+JSON.stringify({route:'manual',index:0,status:'PASS',stage:'run-isolation',clicked:true,checkpoints,diagnosticRuns,generations:{initial:gens,cancelled:oldGen,current:newGen}}));
}
