import type {Board} from "./main";
import {revealReply} from "./testDisplayMode";
import sample from "./testVerbatimFinal.json";

export const memoryReference = (text?:string) => text === sample.receipt || !!text?.includes("歷史搜尋或 SOP 只供參考");

// Isolated synthetic --company fixture only. Check the same assigned Ticket,
// then a real explicit recheck; emit fixed test markers, never model text.
export async function testReferenceRetention(
  wait:(f:()=>boolean)=>Promise<void>, read:()=>Promise<Board>,
  showDetails:(id:string)=>Promise<void>, id:string,
) {
  const invoke=window.__TAURI__.core.invoke;
  const checkedWait=async(stage:string,predicate:()=>boolean)=>{
    try {await wait(predicate);} catch {throw Error("reference-retention: "+stage);}
  };
  const before=await read(),old=before.cases[id].sessions.standard;
  const raw=await invoke<{state:string;parts:string[]|null;history_labels:string[];verified_quotes:unknown[]}>(
    "opencode_final_text",{id,generation:old.generation});
  try {await showDetails(id);} catch {throw Error("reference-retention: initial detail");}
  const card='.msg[data-current][data-case="'+id+'"]';
  if(raw.state==="saved") {
    const m = before.agent.messages.find(message => message.number === old.issue?.chat_message);
    if(!raw.parts?.join("") || raw.history_labels.length || raw.verified_quotes.length ||
       old.issue?.text!==sample.receipt || old.turns.length || old.state!=="received" || old.draft ||
       m?.text!==sample.receipt || m.evidence.length || m.advice || m.retry)
      throw Error("reference restart retained raw state");
    await checkedWait("restart receipt",()=>document.querySelector(card+" [data-opencode-final-text]")?.textContent===raw.parts!.join(""));
    if(document.querySelector(card+" [data-local-analysis-reply]"))throw Error("provisional analysis replayed after restart");
    await invoke("rendered",{step:sample.companySteps.restart + (id==="OPS-402" ? 10 : 0)});
    return;
  }
  if(!raw.parts?.length)throw Error("automatic reference request had no final text");
  const button=()=>document.querySelector<HTMLButtonElement>(card+' [data-investigate="'+id+'"]:enabled');
  await checkedWait("recheck button",()=>!!button());button()!.click();
  let b=await read();
  for(let n=0;n<600;n++) {
    b=await read();const s=b.cases[id].sessions.standard;
    if(s.generation>old.generation && s.state==="received" && !b.model.question)break;
    if(n===599)throw Error("reference recheck did not settle");
    await new Promise(r=>setTimeout(r,100));
  }
  const s=b.cases[id].sessions.standard,m=b.agent.messages.find(m=>m.number===s.issue?.chat_message);
  const text=s.issue?.text || "";
  if(!m || m.text!==text || m.retry || m.advice || m.evidence.length || s.turns.length ||
     !text.startsWith("AI 初版回覆｜尚未驗證") || !text.includes("歷史搜尋或 SOP 只供參考") || !text.includes(id+" 服務延遲") ||
     !text.replace(/\s+/g," ").includes(id+" 監控 231ms") || !text.includes("回覆草稿（未送出）請提供影響時段") ||
     /REF_RESTRICTED|REF_FORMAT|P002|REWRITTEN_MEASUREMENT/.test(text))
    throw Error("reference analysis, next step or non-evidence boundary lost");
  try {await showDetails(id);} catch {throw Error("reference-retention: completed detail");}
  const receipt=await invoke<{parts:string[]|null;history_labels:string[]}>("opencode_final_text",{id,generation:s.generation});
  const exact=receipt.parts?.join("");
  if(!exact || !exact.includes(id+" 服務延遲") || !exact.includes("回覆草稿（未送出）請提供影響時段"))
    throw Error("history reply missing from this generation");
  const original=()=>document.querySelector(card+" [data-opencode-final-text]");
  await revealReply(wait,card);
  await checkedWait("complete inert reply",()=>!!original()?.getClientRects().length && original()?.textContent===exact);
  if(original()!.childElementCount)throw Error("original history response interpreted as markup");
  if(exact.startsWith("## ")) {
    if(!["**第一代建議**","Modify，尚未核對尖峰時間","未確認影響人數","請使用者提供時段"].every(v=>text.includes(v)))
      throw Error("literal formatted reference answer lost");
  } else if(!text.includes("引文未核對，不列為證據") || !text.includes("可核對並顯示 2 則")) {
    throw Error("unverified reference promoted or current quotes lost");
  }
  if(JSON.stringify(receipt.history_labels)!==JSON.stringify(["ARCH-901"]))throw Error("registered history label lost");
  await checkedWait("history label",()=>!!document.querySelector('[data-opencode-final="'+id+'"] [data-history-references]')?.textContent?.includes("ARCH-901"));
  const item=b.cases[id];
  if(!item.review?.reason || item.review.at || item.review.draft || item.contact || item.closed || item.prompt?.kind==="review")throw Error("reference enabled review or side effect");
  await invoke("rendered",{step:220});
  for(const [index,action] of sample.actions.entries())if(text.includes(action))await invoke("rendered",{step:230+index});
}

export const referenceAnswer = "已核對本案引文，請人工確認調查結論。";
const currentQuotes = (id:string) => [id+" 工單延遲", id+" 監控 "+(id==="OPS-401"?"231":"608")+"ms"];
const normalize = (s:string) => s.normalize("NFKC").replace(/\s+/g," ").trim();

export function checkReferenceEvidence(b:Board, id:string, count=1) {
  const item=b.cases[id], session=item.sessions.standard;
  if(session.state!=="done" || session.issue || session.draft || session.turns.length!==count ||
     !item.review || item.review.reason || item.review.at!==0 || item.review.draft ||
     item.contact || item.closed || item.prompt?.kind!=="review" || b.pending.length)
    throw Error("Expected current evidence ready for manual review without a draft or side effect");
  for(const turn of session.turns) {
    const msg=b.agent.messages.find(m=>m.number===turn.chat_message);
    const quotes=turn.evidence.filter(e=>!e.startsWith("Jira "+id+" · ")).map(normalize);
    if(!msg || msg.text!==turn.answer || !turn.answer.startsWith(referenceAnswer+"\n\n待確認事項\n") ||
       /建議下一步|回覆草稿（未送出）|可能引用他案|合成來源格式尚未支援|合成 SOP 尚未分類|合成來源暫停|REWRITTEN_MEASUREMENT|ENTRY分析|P002/.test(msg.text) ||
       msg.retry || msg.advice ||
       turn.advice || JSON.stringify(msg.evidence)!==JSON.stringify(turn.evidence) ||
       JSON.stringify(quotes)!==JSON.stringify(currentQuotes(id).map(q=>"MCP OpenCode · "+q)))
      throw Error("Mixed reference changed the conclusion or current evidence");
  }
}

export async function checkReferenceCard(wait:(f:()=>boolean)=>Promise<void>, id:string) {
  const card='.msg[data-current][data-case="'+id+'"]';
  await wait(()=>{
    const row=document.querySelector(card);
    const proof=normalize(row?.querySelector(".proofList")?.textContent ?? "");
    return !!row?.textContent?.includes(referenceAnswer) && currentQuotes(id).every(q=>proof.includes(q))
      && !!row.querySelector(".reviewPanel label textarea") && !!row.querySelector(".reviewPanel > button:disabled");
  });
}

// This fixture sends both structured current observations and reference-only
// content. Check the live receipt separately from the durable review card.
export async function testReferenceEvidence(
  wait:(f:()=>boolean)=>Promise<void>, read:()=>Promise<Board>,
  showDetails:(id:string)=>Promise<void>, id:string,
) {
  const invoke=window.__TAURI__.core.invoke;
  const second=id==="OPS-402", panel='[data-opencode-final="'+id+'"]';
  let b=await read();
  for(let count=1;count<=2;count++) {
    const session=b.cases[id].sessions.standard;
    const raw=await invoke<{state:string;parts:string[]|null;history_labels:string[];verified_quotes:unknown[];
      source_failed?:boolean;progress:import("./OpenCodeProgress").Progress|null}>(
      "opencode_final_text",{id,generation:session.generation});
    const restart=raw.state==="saved";
    checkReferenceEvidence(b,id,restart && !second && session.turns.length===2 ? 2 : count);
    await showDetails(id);
    await checkReferenceCard(wait,id);
    const original=()=>document.querySelector(panel+" [data-opencode-final-text]");
    if(restart) {
      if(!raw.parts?.join("") || raw.history_labels.length || raw.verified_quotes.length || !raw.progress?.finished ||
         document.querySelector(panel+" [data-history-references], "+panel+" [data-local-analysis-reply]"))
        throw Error("Saved reply lost or reference promoted after restart");
      await wait(()=>original()?.textContent===raw.parts!.join("") && !original()?.childElementCount);
      await invoke("rendered",{step:sample.companySteps.restart+(second?10:0)});
      return;
    }
    const exact=raw.parts?.join("");
    if(!exact)throw Error("Reference request had no final text");
    await revealReply(wait,panel);
    await wait(()=>!!original()?.getClientRects().length && original()?.textContent===exact);
    if(original()!.childElementCount)throw Error("Original response interpreted as markup");
    const reply=JSON.parse(exact);
    if(reply.next!=="回覆草稿（未送出）請提供影響時段" ||
       !currentQuotes(id).every((q,i)=>normalize(reply.evidence[i])===q))
      throw Error("Reference response lost the original observations or next step");
    const text=session.turns.at(-1)!.answer;
    const mixed=reply.evidence.includes(id+" REWRITTEN_MEASUREMENT 999ms");
    const labels=mixed && !second ? ["ARCH-901"] : [];
    if(JSON.stringify(raw.history_labels)!==JSON.stringify(labels))
      throw Error("Wrong history source binding");
    if(labels.length) {
      await wait(()=>!!document.querySelector(panel+" [data-history-references]")?.textContent?.includes("ARCH-901"));
      const label=document.querySelector(panel+" [data-history-references]")!;
      if(!label.textContent?.includes("非本案證據") || label.querySelector("a") || label.textContent.includes("前例曾調整"))
        throw Error("History reference became content/link/evidence");
    } else if(document.querySelector(panel+" [data-history-references]"))throw Error("Unexpected history label");
    const category=second?"sop":"history";
    const tool=raw.progress?.tools.find(t=>t.category===category);
    if(!tool)throw Error("Missing registered reference source");
    let kind:keyof typeof sample.companySteps;
    if(mixed) {
      if(!text.includes("引文未核對，不列為證據") || !text.includes("可核對並顯示 2 則") ||
         !text.includes("歷史搜尋或 SOP 只供參考") || /REF_RESTRICTED|REF_FORMAT/.test(text) ||
         !reply.conclusion.includes(id+" 服務延遲") || reply.evidence.length!==(second?4:5))
        throw Error("Missing mixed current and invalid citations");
      if(!second && count===1) {
        const button=()=>document.querySelector<HTMLButtonElement>('.msg[data-current][data-case="'+id+'"] [data-investigate="'+id+'"]:enabled');
        await wait(()=>!!button());button()!.click();
        for(let n=0;n<600;n++) {
          b=await read();const next=b.cases[id].sessions.standard;
          if(next.generation>session.generation && next.state==="done" && !b.model.question)break;
          if(n===599)throw Error("Reference recheck did not settle");
          await new Promise(r=>setTimeout(r,100));
        }
        continue;
      }
      for(const [index,action] of sample.actions.entries())if(reply.conclusion.includes(action))
        await invoke("rendered",{step:(second?240:230)+index});
      if(!second) {
        await invoke("rendered",{step:220});
        return;
      }
      kind="references";
    } else if(reply.evidence.includes("合成來源暫停")) {
      kind="mcp-error";
      if(!raw.source_failed || !tool.failed || !text.includes("TOOL_RESULT_UNAVAILABLE") || /服務延遲|REF_FORMAT/.test(text))
        throw Error("Unavailable reference tool misclassified");
      await wait(()=>Array.from(document.querySelectorAll(panel+" [data-failed]")).some(el=>Number(el.getAttribute("data-failed"))>0));
    } else {
      if(raw.source_failed || tool.failed)throw Error("Unknown reference format misclassified as tool failure");
      kind=text.includes("REF_FORMAT_UNCLASSIFIED/") ? "quarantine" : "unsupported";
      const code=(kind==="quarantine"?"REF_FORMAT_UNCLASSIFIED/":"REF_FORMAT_UNSUPPORTED/")+category;
      if(!text.includes(code))throw Error("Missing isolation reason or role");
      await wait(()=>!!document.querySelector('.msg[data-current][data-case="'+id+'"]')?.textContent?.includes(code));
    }
    await invoke("rendered",{step:sample.companySteps[kind]+(second?10:0)});
    return;
  }
}
