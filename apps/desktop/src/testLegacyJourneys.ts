import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";
// Independent real UI counterparts; original admission probes stay unchanged.
export async function testLegacyJourneys(wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,enter:(el:HTMLInputElement,value:string)=>void,scenario:string) {
 const [,kind,n]=scenario.split(":"),index=Number(n),id="CI-3142";
 const negative=kind==="legacy-negative";
 const route=kind.startsWith("legacy")?"manual":kind==="general-retry"?"general":kind;
 const terms=negative?["token=SYNTHETIC_LEGACY_VALUE","token 機密短語","authorization: Bearer a","OPS-499 token 更新失敗","user@example.invalid"]:["服務版本需要核對","Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"];
 const actions=["需要核對服務版本","先核對更新作業的失敗時間","先核對輪替作業的生效時間","先核對授權設定的最近變更","先核對叢集設定的到期時間"];
 let stage="entry",clicked=false,controlState="";
 const result=(status:string)=>{throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index,status,stage,clicked,journey:kind,controlState}));};
 async function until(f:(b:Board)=>boolean) {for(let i=0;i<450;i++){const b=await read();if(f(b))return b;await new Promise(r=>setTimeout(r,100));}throw Error("not-observed");}
 async function send(q:string) {const input=document.querySelector<HTMLInputElement>(".composer input")!;enter(input,q);await wait(()=>input.value===q && !!document.querySelector('.composer button[aria-label="送出追問"]:enabled,.composer button[aria-label="重新送出問題"]:enabled'));document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled,.composer button[aria-label="重新送出問題"]:enabled')!.click();clicked=true;}
 try {
  const b=await read();if(b.model.company)throw Error("wrong-mode");
  if(kind.startsWith("legacy")) {
   [...document.querySelectorAll<HTMLButtonElement>(".sidebar > button")].find(v=>v.innerText.startsWith("全部待辦"))!.click();
   await wait(()=>!!document.querySelector(".queue .ticket"));
   [...document.querySelectorAll<HTMLButtonElement>(".queue .ticket")].find(v=>v.innerText.includes(id))!.click();
   await wait(()=>[...document.querySelectorAll<HTMLButtonElement>(".tabs button")].some(v=>v.innerText.trim()==="OpenCode"));
   [...document.querySelectorAll<HTMLButtonElement>(".tabs button")].find(v=>v.innerText.trim()==="OpenCode")!.click();
   const pane=()=>document.querySelector<HTMLElement>('[data-native-case="'+id+'"]');
   await wait(()=>!!pane()?.querySelector<HTMLInputElement>(".compose input") && !pane()!.querySelector<HTMLInputElement>(".compose input")!.disabled);
   if(kind==="legacy-restart") {
    await wait(()=>!!pane()?.querySelector("article"));
    const article=pane()!.querySelector("article")!;
    const question=article.querySelector(":scope > p")?.textContent;
    if(question?.includes(terms[index]) || !question?.includes("原文不保存") ||
       !article.querySelector(".proofRow")?.textContent?.includes(id+" "+terms[index]))return result("FAIL");
    const raw=()=>pane()?.querySelector('[data-native-final="'+id+'"] [data-opencode-final-text]');
    await wait(()=>!!raw()?.textContent);
    if(!raw()!.textContent?.includes("ENTRY分析：") || !raw()!.textContent?.includes("核對部署時間") || raw()!.childElementCount)
      return result("FAIL");
    stage="restart-cleared";return result("PASS");
   }

   const input=pane()!.querySelector<HTMLInputElement>(".compose input")!;enter(input,"請分析；"+terms[index]);
   await wait(()=>!!pane()?.querySelector<HTMLButtonElement>('[data-native="start"]:enabled'));
   stage="dispatch";pane()!.querySelector<HTMLButtonElement>('[data-native="start"]')!.click();clicked=true;
   await wait(()=>pane()?.dataset.state==="done" || !!pane()?.querySelector('[role="alert"]')?.textContent);
   if(negative) {if(pane()?.dataset.state==="done")return result("FAIL");stage="boundary-rejected";return result("PASS");}
   if(pane()?.dataset.state!=="done")return result("FAIL");
   stage="reply";const article=pane()!.querySelector("article")!;
   if(!article.textContent?.includes("ENTRY分析："+actions[index]) || !article.textContent.includes("核對部署時間") || !article.querySelector(".proofRow")?.textContent?.includes(id))return result("FAIL");
  } else {
   if(kind!=="general-retry") {
    await revealShiftHistory(wait);const card='.msg[data-current][data-case="'+id+'"]';
    await wait(()=>!!document.querySelector(card)?.getClientRects().length);document.querySelector<HTMLButtonElement>(card+" .shiftEntry")?.click();
    await wait(()=>!!document.querySelector('[data-investigate="'+id+'"]:enabled'));document.querySelector<HTMLButtonElement>('[data-investigate="'+id+'"]:enabled')!.click();
    stage="neutral-prelude";const seed=await until(b=>["done","blocked"].includes(b.cases[id]?.sessions.standard?.state));controlState=seed.cases[id].sessions.standard.state; if(controlState!=="done")throw Error("neutral-prelude-failed");
    stage="scope-selection";await wait(()=>!!document.querySelector<HTMLButtonElement>(card+" .askCase"));document.querySelector<HTMLButtonElement>(card+" .askCase")!.click();await wait(()=>document.querySelector(".composer input")?.getAttribute("aria-describedby")==="questionScope");
   }
   if(kind!=="follow") {
    await send("請建立重試對照");await until(b=>!!b.agent.messages.at(-1)?.retry && !b.model.question);
    await wait(()=>!!document.querySelector(".editFailure:not(:disabled)"));document.querySelector<HTMLButtonElement>(".editFailure:not(:disabled)")!.click();await wait(()=>!!document.querySelector(".editingQuestion"));
   }
   const q=(kind==="general-retry"?"如何判斷服務延遲的影響範圍？":"請分析 "+id+" 延遲原因及影響")+"；"+terms[index];
   stage="dispatch";const number=(await read()).agent.messages.at(-1)?.number;await send(q);
   const done=await until(b=>!!document.querySelector('p.warning[role="alert"]')?.textContent || (!b.model.question && b.agent.messages.at(-1)?.number!==number));
   if(document.querySelector('p.warning[role="alert"]')?.textContent)return result("FAIL");
   stage="reply";const m=done.agent.messages.at(-1)!;
   if(m.retry || !m.text.includes("ENTRY分析："+actions[index]) || !(m.text+(m.advice?.next||"")).includes("核對部署時間") || (kind!=="general-retry" && !m.evidence.some(e=>e.includes(id))))return result("FAIL");
   await wait(()=>!!document.querySelector('.msg[data-line="agent-'+m.number+'"]')?.textContent?.includes("ENTRY分析"));
  }
  stage="visible-answer";return result("PASS");
 } catch(e){if(String(e).includes("ACCEPTANCE_RESULT="))throw e;return result("FAIL");}
}
