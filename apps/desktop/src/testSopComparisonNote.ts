import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";
import sample from "./testVerbatimFinal.json";

// Provider-only synthetic payloads. Read the actual reply element to catch
// parsing, reformatting, truncation or accidental HTML interpretation.
export async function testVerbatimFinal(
  wait: (f: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enter: (el: HTMLInputElement, value: string) => void, scenario: string,
) {
  const route = scenario.split(":")[1] as keyof typeof sample.questions;
  const id = route === "manual" ? "OPS-401" : route === "monitor" ? "KUMA-1" : undefined;
  const question = sample.questions[route];
  const ticketSop = scenario.endsWith(":sop-source");
  const sopReply = {...sample.sopReply};
  if (scenario.endsWith(":echo:sop-source")) {
    sopReply.conclusion = sample.sopEcho.conclusion;
    sopReply.next = sample.sopEcho.next;
  }
  const expected = ticketSop ? JSON.stringify(sopReply, null, 2)
    : route === "sop" || route === "comparison" ? sample.structured : sample.markdown;
  const marker = "SYNTHETIC_FINAL_ONLY";
  const privateValues = [marker, sample.sopEcho.password, sample.sopEcho.token, sample.sopReply.conclusion, sample.sopReply.next];
  const invoke = window.__TAURI__.core.invoke;
  let stage = "ready";
  const result = (status: string, facts: Record<string, boolean> = {}) => {
    throw Error("ACCEPTANCE_RESULT=" + JSON.stringify({route, index: 0, status, stage, ...facts}));
  };
  async function until(check: (b: Board) => boolean) {
    for (let n = 0; n < 450; n++) {
      const b = await read();
      if (check(b)) return b;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error("timeout");
  }
  try {
    const before = await until(b => b.assignments?.state === "ready" && (!id || !!b.cases[id]));
    if (scenario.endsWith(":restart:sop-source")) {
      stage = "restart-cleared";
      const session = before.cases["OPS-401"].sessions.standard;
      const message = before.agent.messages.find(m => m.number === session.issue?.chat_message);
      const preview = await invoke<{state:string;parts:string[]|null;history_labels:string[];verified_quotes:unknown[]}>(
        "opencode_final_text", {id, generation: session.generation});
      await revealShiftHistory(wait);
      const card = '.msg[data-current][data-case="OPS-401"]';
      await wait(() => !!document.querySelector(card)?.getClientRects().length);
      document.querySelector<HTMLButtonElement>(card + " .shiftEntry")?.click();
      await wait(() => !!document.querySelector(card)?.textContent?.includes("重開後不重播"));
      const visible = JSON.stringify(before) + document.body.textContent;
      const cleared = session.state === "received" && !session.turns.length && !session.draft
        && session.issue?.text === sample.receipt && message?.text === sample.receipt
        && !message.evidence.length && !message.advice && !message.retry && !before.pending.length
        && preview.state === "not_retained" && preview.parts === null && !preview.history_labels.length && !preview.verified_quotes.length
        && !document.querySelector("[data-opencode-final-text], [data-local-analysis-reply]")
        && privateValues.every(value => !visible.includes(value));
      result(cleared ? "PASS" : "FAIL");
    }
    await invoke("safe_diagnostics", {enabled: true});
    stage = "dispatch";
    if (id) {
      const button = () => document.querySelector<HTMLButtonElement>('[data-investigate="' + id + '"]:enabled');
      await wait(() => !!button());
      button()!.click();
    } else {
      enter(document.querySelector<HTMLInputElement>(".composer input")!, question);
      const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled');
      await wait(() => !!send());
      send()!.click();
    }
    stage = "receipt";
    const b = await until(b => !b.model.question && (id
      ? ["done", "received"].includes(b.cases[id]?.sessions.standard?.state)
      : b.agent.messages.at(-1)?.number !== before.agent.messages.at(-1)?.number));
    const m = b.agent.messages.at(-1);
    const selector = id ? '.msg[data-current][data-case="' + id + '"]' : '.msg[data-line="agent-' + m?.number + '"]';
    stage = "display";
    const card = () => document.querySelector<HTMLElement>(selector);
    const raw = () => card()?.querySelector<HTMLElement>("[data-opencode-final-text]");
    await wait(() => !!raw()?.getClientRects().length);
    const shown = card()!.textContent || "";
    type Diagnostics = {runs: {events: {stage: string; status: string}[]}[]};
    const diagnostics = await invoke<Diagnostics>("safe_diagnostics");
    const facts: Record<string, boolean> = {
      exact: raw()!.textContent === expected,
      inert: raw()!.childElementCount === 0,
      unverified: /尚未驗證|未經查證|尚未查證|未驗證|非本案證據/.test(shown),
      received: !/調查未完成|這次調查沒有完成|無法取得回覆/.test(shown) && !m?.retry,
      noPromotion: !b.agent.messages.some(msg => msg.evidence.some(e => e.includes(marker))) &&
        Object.values(b.cases).every(c => !c.sessions.standard?.turns.length && !c.sessions.standard?.draft),
      diagnosticsClean: privateValues.every(value => !JSON.stringify(diagnostics).includes(value)),
    };
    if (ticketSop) {
      const events = diagnostics.runs.flatMap(r => r.events).filter(e => e.stage === "sop");
      const issue = b.cases["OPS-401"].sessions.standard.issue;
      const issueText = issue?.text ?? "";
      // Transport success by itself does not prove that ADE accepted a manual.
      facts.sopAccepted = events.some(e => e.status === "success") && !events.some(e => e.status === "failed")
        && issueText.startsWith("AI 初版回覆｜尚未驗證") && issueText.includes("SOP 只供參考")
        && issueText.includes(sopReply.conclusion) && issueText.includes(sopReply.next)
        && !/REF_RESTRICTED|REF_FORMAT|REF_MODEL_REFERENCE/.test(shown);
      facts.referenceOnly = !!m && m.number === issue?.chat_message && m.text === issueText && !m.evidence.length && !m.advice
        && sample.sopReply.evidence.every(quote => issueText.includes(quote))
        && !/SYNTHETIC_SOP_ONLY|SYNTHETIC_TOKEN|shift@example\.invalid|1700000000000|operations\/runbook\//.test(
          shown + JSON.stringify(diagnostics) + JSON.stringify(b));
    }
    stage = "verbatim";
    result(Object.values(facts).every(Boolean) ? "PASS" : "FAIL", facts);
  } catch (err) {
    if (String(err).includes("ACCEPTANCE_RESULT=")) throw err;
    result("FAIL");
  }
}

// Check the independent, volatile unverified chat note. This test must not
// mistake the user's question, a reference label, or generic failure for a note.
export async function testSopComparisonNote(wait:(f:()=>boolean)=>Promise<void>,read:()=>Promise<Board>,enter:(el:HTMLInputElement,value:string)=>void,scenario:string) {
 const [,route,,index,encoded]=scenario.split(":"),term=decodeURIComponent(encoded);
 const question=route==="sop"?"查 SOP："+term:"比較 OPS-401 和 OPS-402："+term;
 const until=async(f:(b:Board)=>boolean)=>{for(let i=0;i<450;i++){const b=await read();if(f(b))return b;await new Promise(r=>setTimeout(r,100));}throw Error("timeout");};
 let clicked=false;
 const result=(status:string,facts:Record<string,unknown>)=>{throw Error("ACCEPTANCE_RESULT="+JSON.stringify({route,index:Number(index),status,stage:"primary-unverified-note",clicked,...facts}));};
 try {
  await until(b=>b.assignments?.state==="ready");
  await window.__TAURI__.core.invoke("safe_diagnostics",{enabled:true});
  const before=await read(),previous=before.agent.messages.at(-1)?.number;
  const input=document.querySelector<HTMLInputElement>(".composer input")!;
  enter(input,question);
  await wait(()=>!!document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled'));
  document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled')!.click();clicked=true;
  const b=await until(b=>!!document.querySelector('p.warning[role="alert"]')?.textContent || (!b.model.question&&b.agent.messages.at(-1)?.number!==previous));
  const m=b.agent.messages.at(-1)!;
  await wait(()=>!!document.querySelector('.msg[data-line="agent-'+m.number+'"]'));
  const card=document.querySelector<HTMLElement>('.msg[data-line="agent-'+m.number+'"]')!;
  const shown=card.textContent||"";
  const expected="ENTRY分析：核對「"+term+"」的變更時序";
  const narrativeVisible=!!card.getClientRects().length&&shown.includes(expected);
  const unverified=/尚未驗證|未經查證|尚未查證|未驗證|非本案證據/.test(shown);
  const referenceLabeled=route!=="sop"||shown.includes("手冊參考");
  const noPromotion=!m.evidence.some(e=>e.includes(term)) && (route!=="sop"||m.evidence.length===0)
    && Object.values(b.cases).every(c=>!c.sessions.standard?.turns.some(t=>t.evidence.some(e=>e.includes(term))));
  const originalQuestion=m.question===question;
  const codes=["PRIVACY_REJECTED","SCOPE_REJECTED","REJECTED","FORMAT_UNSUPPORTED"].filter(c=>m.text.includes(c));
  const diagnostics=await window.__TAURI__.core.invoke<any>("safe_diagnostics");
  const failures=diagnostics.runs.flatMap((r:any)=>r.events.filter((e:any)=>e.status==="failed")
    .map((e:any)=>({stage:e.stage,rule:e.rule_id,field:e.field_path,reason:e.reason,privacy_detail:e.privacy_detail})));
  result(narrativeVisible&&unverified&&referenceLabeled&&noPromotion&&originalQuestion?"PASS":"FAIL",
    {narrativeVisible,unverified,referenceLabeled,noPromotion,originalQuestion,retry:!!m.retry,codes,failures});
 } catch(error) {
  if(String(error).includes("ACCEPTANCE_RESULT="))throw error;
  result("FAIL",{testError:true});
 }
}
