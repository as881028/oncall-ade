import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";
export async function testJourneyBoundaries(wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,enter:(el:HTMLInputElement|HTMLTextAreaElement,value:string)=>void,scenario:string){
 const [,route,n]=scenario.split(":"),index=Number(n);
 const values=route==="monitor"?["token=SYNTHETIC_MONITOR_VALUE","user@example.invalid","token 機密短語"]:["比較 OPS-401 和 OPS-402；authorization: Bearer a","比較 OPS-401 和 OPS-499；token 更新失敗"];
 const value=values[index];let b=await read();
 for(let i=0;i<300 && b.assignments?.state!=="ready";i++){await new Promise(r=>setTimeout(r,100));b=await read();}
 if(route==="monitor"){
  for(let i=0;i<300 && !b.cases["KUMA-1"];i++){await new Promise(r=>setTimeout(r,100));b=await read();}
  await revealShiftHistory(wait);document.querySelector<HTMLButtonElement>('.msg[data-current][data-case="KUMA-1"] .shiftEntry')?.click();
  await wait(()=>!!document.querySelector('[data-investigate="KUMA-1"]:enabled'));document.querySelector<HTMLButtonElement>('[data-investigate="KUMA-1"]:enabled')!.click();
  for(let i=0;i<450;i++){b=await read();if(["done","received","blocked"].includes(b.cases["KUMA-1"]?.sessions.standard?.state))break;await new Promise(r=>setTimeout(r,100));}
  if(!["done","received","blocked"].includes(b.cases["KUMA-1"]?.sessions.standard?.state) || JSON.stringify(b.cases["KUMA-1"]).includes(value))throw Error("unsafe-monitor-retained");
 }else{
  const before=b.agent.messages.length,input=document.querySelector<HTMLInputElement>(".composer input")!;enter(input,value);
  await wait(()=>input.value===value && !!document.querySelector('.composer button[aria-label="送出追問"]:enabled'));document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled')!.click();
  await wait(()=>!!document.querySelector('p.warning[role="alert"]')?.textContent);b=await read();if(b.model.question || b.agent.messages.length!==before)throw Error("unsafe-comparison-dispatched");
 }
 throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index,status:"PASS",stage:"boundary-rejected",clicked:true}));
}

export async function testJourneyEvidence(wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,enter:(el:HTMLInputElement|HTMLTextAreaElement,value:string)=>void,scenario:string) {
 const [,route,n]=scenario.split(":");
 const {testEntryAcceptance}=await import("./testEntryAcceptance");
 try {await testEntryAcceptance(wait,read,enter,"entry-acceptance:"+route+":"+n);}catch(e){if(!String(e).includes('"status":"PASS"'))throw e;}
 const b=await read(),m=b.agent.messages.at(-1)!;
 const selector=route==="comparison"?'.msg[data-line="agent-'+m.number+'"]':'.msg[data-current][data-case="KUMA-1"]';
 const expected=route==="comparison"?["OPS-401","OPS-402"]:[["服務版本需要核對","Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"][Number(n)]];
 await wait(()=>!!document.querySelector(selector+" details.proofList > summary"));
 const detail=document.querySelector<HTMLDetailsElement>(selector+" details.proofList")!;
 if(!detail.open)detail.querySelector<HTMLElement>("summary")!.click();
 await wait(()=>expected.every(text=>[...document.querySelectorAll<HTMLElement>(selector+" .proofRow")].some(row=>!!row.getClientRects().length && row.textContent?.includes(text))));
 throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index:Number(n),status:"PASS",stage:"visible-analysis-and-sources",clicked:true}));
}
