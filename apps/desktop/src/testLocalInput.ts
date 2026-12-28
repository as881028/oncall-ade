import type {Board} from "./main";
import {checkReferenceCard, checkReferenceEvidence} from "./testReferenceRetention";
import {revealReply, revealShiftHistory} from "./testDisplayMode";

// Test-only WebView actions. Configuration is seeded in an isolated fixture DB.
export async function testLocalInput(
  wait:(check:()=>boolean)=>Promise<void>, read:()=>Promise<Board>,
  enter:(el:HTMLInputElement|HTMLTextAreaElement,value:string)=>void, scenario:string,
) {
  const [,route,index]=scenario.split(":");
  const terms=scenario.startsWith("local-negative:")?["token=SYNTHETIC_INPUT_VALUE","OPS-499 token 更新失敗","OPS-401 authorization: Bearer a","OPS-401 OPS-402 token 更新失敗","%74oken=a"]:["服務版本需要核對","Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"];
  const term=terms[Number(index)];
  let initial=await read();
  const id=route==="personal"?"CI-3142":route==="monitor"?"KUMA-1":"OPS-401";
  const action=["需要核對服務版本","先核對更新作業的失敗時間","先核對輪替作業的生效時間","先核對授權設定的最近變更","先核對叢集設定的到期時間"][Number(index)];
  if((route==="personal")===initial.model.company)throw Error("Wrong company/personal fixture mode");
  if(scenario.startsWith("local-negative:")) {
    for(let n=0;n<300 && (await read()).assignments?.state!=="ready";n++)await new Promise(r=>setTimeout(r,100));
    const before=await read(),input=document.querySelector<HTMLInputElement>(".composer input")!;
    enter(input,term);
    await wait(()=>input.value===term && !!document.querySelector('.composer button[aria-label="送出追問"]:enabled'));
    document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled')!.click();
    await wait(()=>!!document.querySelector('p.warning[role=alert]')?.textContent);
    const after=await read();
    if(after.model.question || after.agent.messages.length!==before.agent.messages.length)throw Error("rejected input started a request");
    throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index:Number(index),status:"PASS",stage:"input-rejected",clicked:true}));
  }
  if(scenario.startsWith("local-input-restart:") || scenario.startsWith("local-question-restart:")) {
    for(let n=0;n<300 && initial.model.company && initial.assignments?.state!=="ready";n++) {
      await new Promise(r=>setTimeout(r,100));
      initial=await read();
    }
    if(route==="feedback") {
      checkReferenceEvidence(initial,id);
      if(initial.agent.messages.some(m=>m.text.includes("ENTRY分析")))throw Error("reference-narrative-restored");
    }
    if(initial.model.question || initial.model.question_links?.volatile?.length)throw Error("transient input survived restart");
    if(Number(index)>0 && initial.agent.messages.some(m=>m.question.includes(term)))throw Error("original transient question persisted");
    const invoke=window.__TAURI__.core.invoke;
    let restored:string|undefined;
    if(scenario.startsWith("local-question-restart:")) {
      const key="agent-"+initial.agent.messages.at(-1)?.number;
      restored=(await invoke<{text:string}|null>("opencode_reply",{key}))?.text;
    } else {
      const generation=initial.cases[id]?.sessions.standard?.generation;
      if(generation===undefined)throw Error("saved case generation missing");
      const receipt=await invoke<{state:string;parts:string[]|null;verified_quotes:unknown[];history_labels:string[]}>("opencode_final_text",{id,generation});
      if(receipt.state!=="saved" || receipt.verified_quotes.length || receipt.history_labels.length)
        throw Error("missing saved answer or stale source receipts");
      restored=receipt.parts?.join("");
    }
    if(!restored?.includes("ENTRY分析：") || !restored.includes("核對部署時間"))throw Error("saved final answer missing");
    await new Promise(r=>setTimeout(r,100));
    if(document.querySelector('[data-local-analysis-input]'))throw Error("transient label survived restart");
    throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index:Number(index),status:"PASS",stage:"restart-cleared",clicked:false,answerRestored:true}));
  }
  let stage="entry", clicked=false;
  const sleep=()=>new Promise(r=>setTimeout(r,100));
  async function until(check:(b:Board)=>boolean, max=450) {
    for(let i=0;i<max;i++){const b=await read();if(check(b))return b;await sleep();}
    throw Error("timeout");
  }
  async function details() {
    await revealShiftHistory(wait);
    const card='.msg[data-current][data-case="'+id+'"]';
    await wait(()=>!!document.querySelector(card)?.getClientRects().length);
    document.querySelector<HTMLButtonElement>(card+" .shiftEntry")?.click();
    await wait(()=>!document.querySelector(card+" .shiftEntry"));
  }
  async function send(question:string) {
    const input=document.querySelector<HTMLInputElement>(".composer input")!;
    enter(input,question);
    await wait(()=>input.value===question && !!document.querySelector('.composer button[aria-label="送出追問"]:enabled, .composer button[aria-label="重新送出問題"]:enabled'));
    document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled, .composer button[aria-label="重新送出問題"]:enabled')!.click();clicked=true;
  }
  async function answer(question:string) {
    stage="dispatch";
    const before=await read(), number=before.agent.messages.at(-1)?.number;
    await send(question);
    const b=await until(b=>!!document.querySelector("p.warning[role=alert]")?.textContent ||
      (!b.model.question && b.agent.messages.at(-1)?.number!==number && b.agent.messages.at(-1)?.question===question));
    const m=b.agent.messages.at(-1);
    if(document.querySelector("p.warning[role=alert]")?.textContent)throw Error("input-rejected");
    stage="reply";
    if(!m || m.retry || !m.text.includes("ENTRY分析："+action) || !(m.text+(m.advice?.next||"")).includes("核對部署時間"))throw Error("no-complete-answer");
    await wait(()=>!!document.querySelector('.msg[data-line="agent-'+m.number+'"]')?.textContent?.includes("ENTRY分析"));
    return b;
  }
  try {
    if(route!=="personal")await until(b=>b.assignments?.state==="ready");
    if(route==="manual" || route==="monitor" || route==="feedback") {
      stage="source";
      await until(b=>!!b.cases[id] || !!b.monitor_error);
      if(!(await read()).cases[id])throw Error("source-unavailable");
      await details();
      const button=()=>document.querySelector<HTMLButtonElement>('[data-investigate="'+id+'"]:enabled');
      await wait(()=>!!button());stage="dispatch";button()!.click();clicked=true;
      const b=await until(b=>b.cases[id]?.sessions.standard?.state==="done");
      stage="reply";
      const session=b.cases[id].sessions.standard;
      const turn=session.turns.at(-1);
      const text=(turn?.answer || session.issue?.text || "")+(turn?.advice?.next||"");
      if(route==="feedback") {
        stage="reference";
        checkReferenceEvidence(b,id);
        await checkReferenceCard(wait,id);
        await wait(()=>!!document.querySelector('[data-opencode-final="'+id+'"] [data-history-references]')?.textContent?.includes("ARCH-901"));
        if(!text.includes("歷史搜尋或 SOP 只供參考") || /REF_RESTRICTED|REF_FORMAT/.test(text) ||
           turn?.evidence.some(e=>e.includes("ARCH-901") || e.includes(term)))throw Error("reference-promoted-to-evidence");
        const expected=JSON.stringify({conclusion:id+" ENTRY分析："+action,evidence:[id+" 工單延遲",id+" 監控 231ms"],next:"核對部署時間"});
        const raw=()=>document.querySelector('[data-opencode-final="'+id+'"] [data-opencode-final-text]');
        await revealReply(wait,'[data-opencode-final="'+id+'"]');
        await wait(()=>!!raw()?.getClientRects().length && raw()?.textContent===expected);
        if(raw()!.childElementCount)throw Error("original-answer-changed");
      } else if(!text.includes("ENTRY分析："+action) || !text.includes("核對部署時間") || !turn?.evidence.length)
        throw Error("source-or-answer-rejected");
      stage="evidence";
      if(route!=="feedback" && !turn?.evidence.some(e=>e.includes(route==="manual"?id+" "+term:term)))throw Error("tested-source-not-adopted");
      await wait(()=>!!document.querySelector('.msg[data-current][data-case="'+id+'"]')?.textContent?.includes("ENTRY分析"));
    } else {
      if(route==="follow" || route==="retry") {
        await details();
        const button=()=>document.querySelector<HTMLButtonElement>('[data-investigate="'+id+'"]:enabled');
        await wait(()=>!!button());button()!.click();
        const seed=await until(b=>["done","blocked"].includes(b.cases[id]?.sessions.standard?.state));
        if(seed.cases[id].sessions.standard.state!=="done")throw Error("prelude-not-complete");
      }
      if(route==="follow" || route==="retry") {
        const button=()=>document.querySelector<HTMLButtonElement>('.msg[data-current][data-case="'+id+'"] .askCase');
        await wait(()=>!!button());button()!.click();
        await wait(()=>document.querySelector(".composer input")?.getAttribute("aria-describedby")==="questionScope");
      }
      if(route==="retry") {
        await send("請建立重試對照");
        await until(b=>!!b.agent.messages.at(-1)?.retry && !b.model.question);
        await wait(()=>!!document.querySelector<HTMLButtonElement>(".editFailure:not(:disabled)"));
        document.querySelector<HTMLButtonElement>(".editFailure:not(:disabled)")!.click();
        await wait(()=>!!document.querySelector(".editingQuestion"));
      }
      const base=["follow","retry"].includes(route)?"請分析 OPS-401 延遲原因及影響":route==="comparison"?"比較 OPS-401 和 OPS-402 的延遲原因及影響":route==="sop"?"查 SOP":"如何判斷服務延遲的影響範圍？";
      await answer(base+"；"+term);
      if(Number(index)>0)await wait(()=>!!document.querySelector('[data-local-analysis-input]')?.textContent?.includes('原文不保存'));
    }
    throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index:Number(index),status:"PASS",stage:"visible-answer",clicked}));
  } catch(error) {
    if(String(error).includes("ACCEPTANCE_RESULT="))throw error;
    throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index:Number(index),status:"FAIL",stage,clicked,reason:String(error).includes("timeout")?"not-observed":"rejected-or-incomplete"}));
  }
}
