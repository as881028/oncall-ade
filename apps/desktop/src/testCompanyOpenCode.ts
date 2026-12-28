import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";
import type {Progress} from "./OpenCodeProgress";
import {checkDirectAnswer} from "./testPersonalOpenCode";
import {memoryReference, testReferenceRetention, checkReferenceEvidence, referenceAnswer, testReferenceEvidence} from "./testReferenceRetention";
import sample from "./testVerbatimFinal.json";

// The host cannot read a transient answer from SQLite. Check it while
// visible and signal only the matched synthetic scenario and Ticket.
async function checkProvisional(id: string, text: string) {
  const second = id === "OPS-402";
  const invoke = window.__TAURI__.core.invoke;
  let kind: keyof typeof sample.companySteps;
  if (text.includes("本輪沒有成功")) kind = "empty";
  else if (text.includes("6 則引用")) {
    kind = "unmatched";
    if (!/服務延遲.*6 則引用.*0 則/s.test(text) || text.includes("未取得的量測"))
      throw Error("Unmatched references promoted or lost");
  } else {
    if (!text.replace(/\s+/g," ").includes(id + " 監控 " + (second ? "608" : "231") + "ms"))
      throw Error("Wrong or missing current reading");
    if (text.includes("REF_FORMAT_UNSUPPORTED/")) kind = "unsupported";
    else if (text.includes("REF_FORMAT_UNCLASSIFIED/")) kind = "quarantine";
    else if (text.includes("TOOL_RESULT_UNAVAILABLE")) {
      kind = "mcp-error";
      if (/服務延遲|REF_FORMAT/.test(text)) throw Error("Unavailable tool misclassified");
    } else {
      if (!text.includes("回覆草稿（未送出）請提供影響時段") || /P002|REWRITTEN_MEASUREMENT/.test(text))
        throw Error("Reference next step lost or invalid quote promoted");
      if (text.includes("[初判]")) {
        kind = "natural";
        if (!text.includes("未確認影響人數") || text.includes("本案可核對的引文"))
          throw Error("Free text lost or promoted");
      } else {
        kind = "references";
        if (!text.includes("引文未核對，不列為證據") || !text.includes("可核對並顯示 2 則"))
          throw Error("Citation mismatch or current quote count lost");
        for (const [index, action] of sample.actions.entries()) {
          if (second && text.includes(action)) await invoke("rendered", {step: 240 + index});
        }
      }
    }
  }
  await invoke("rendered", {step: sample.companySteps[kind] + (second ? 10 : 0)});
}

// Exercise the real WebView button without overwriting the operator's clipboard.
async function checkReplyPane(id: string, expected: string, wait: (test: () => boolean) => Promise<void>) {
  // The receipt and Board refresh separately. A running pane can already
  // show final text before it switches to the settled USER reply.
  const target = '.shiftPane .customerReply[data-opencode-final="' + id + '"]';
  await wait(() => {
    const pane = document.querySelector(target);
    return expected ? pane?.querySelector("[data-opencode-final-text]")?.textContent === expected
      : !!pane?.querySelector("[data-opencode-final-empty]")?.textContent?.match(/沒有回覆|沒收到回覆/);
  });
  const pane = document.querySelector<HTMLElement>(target)!;
  const proof = pane?.querySelector<HTMLDetailsElement>("details.proofList");
  const copy = pane?.querySelector<HTMLButtonElement>(".copyReply");
  const raw = pane?.querySelector<HTMLElement>("[data-opencode-final-text]");
  const draft=pane.querySelector<HTMLButtonElement>(".draftToggle");
  if (/未經查證|尚未驗證|本輪原文|OpenCode 執行狀況|工具傳輸完成|ADOPTION_UNCONFIRMED/.test(pane.innerText))
    throw Error("Technical messages crowded the summary");
  if (!pane.querySelector(".askCase")?.checkVisibility()) throw Error("Missing follow-up button");
  if (!proof || proof.open || proof.querySelector("summary")?.textContent!=="查詢紀錄")
    throw Error("Evidence not initially collapsed");
  if (document.querySelector(".shiftPane .caseRecord:not([hidden])")) throw Error("Record leaked across rounds");
  if (document.querySelector(".shiftPane .reviewPanel")?.checkVisibility())
    throw Error("Review form shown with raw reply");
  if (!expected) {
    if (copy || raw || draft || pane.querySelector(".replyNext")) throw Error("An empty round still offers a previous answer");
    return;
  }
  if (draft?.textContent !== "回覆草稿" || draft.getAttribute("aria-expanded")!=="false" ||
      raw?.checkVisibility() || copy?.checkVisibility() || !pane.querySelector(".replyNext")?.checkVisibility())
    throw Error("Expected a short summary with next step and collapsed draft");
  draft.click();
  await wait(()=>!!copy?.checkVisibility() && !!raw?.checkVisibility());
  if (!copy || raw?.textContent !== expected || raw.childElementCount)
    throw Error("Displayed answer is not the literal final");
  pane.querySelector<HTMLButtonElement>(".ticketDraft button")!.click();
  if(window.getSelection()?.toString()!==expected)throw Error("Selection changed the draft or included controls");
  window.getSelection()?.removeAllRanges();
  proof.querySelector("summary")!.click();
  await wait(() => proof.open && !raw.checkVisibility());
  const rows = proof.querySelectorAll(".proofRow");
  if (rows.length && !rows[0].checkVisibility()) throw Error("Could not expand current evidence");
  await wait(() => !!proof.querySelector("[data-opencode-progress]")?.checkVisibility());
  draft.click();
  await wait(()=>!proof.open && copy.checkVisibility() && raw.checkVisibility());
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writes: string[] = [];
  try {
    Object.defineProperty(navigator, "clipboard", {configurable:true, value:{
      writeText: async (text: string) => { writes.push(text); },
    }});
    copy.click();
    await wait(() => copy.textContent === "已複製");
    if (writes.length !== 1 || writes[0] !== expected) throw Error("Copy altered the final or included evidence");
    Object.defineProperty(navigator, "clipboard", {configurable:true, value:undefined});
    copy.click();
    await wait(() => !!pane.querySelector<HTMLElement>('[role="status"]')?.innerText.includes("手動複製"));
    if (raw.textContent !== expected || getComputedStyle(raw).userSelect === "none")
      throw Error("Copy failure left no manual fallback");
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
}

// Only entered by the isolated --company fixture. A fresh installation
// must deliver both results before the first simulated operator interaction.
export async function testCompanyOpenCode(
  wait: (test: () => boolean) => Promise<void>,
  read: () => Promise<Board>,
  enter: (el: HTMLInputElement | HTMLTextAreaElement, value: string) => void,
) {
  const first = "OPS-401", second = "OPS-402";
  const fetchText=(id:string,generation:number)=>window.__TAURI__.core.invoke<{parts:string[]|null;state:string;history_labels:string[];completion?:string;source_failed?:boolean;progress?:Progress|null}>("opencode_final_text",{id,generation});
  const currentReadings=(id:string)=>[id+" 工單延遲",id+" 監控 "+(id===first?"231":"608")+"ms"];
  const terminal=(text?:string)=>!!text && /^(調查未完成|回覆已收到)｜/.test(text);
  const card = (id: string) => '.msg[data-current][data-case="' + id + '"]';
  async function showDetails(id: string) {
    await revealShiftHistory(wait);
    await wait(() => !!document.querySelector(card(id))?.getClientRects().length);
    await wait(() => !!document.querySelector(card(id) + " .shiftEntry") || !!document.querySelector(card(id) + " .answerText") || !!document.querySelector(card(id) + " [data-local-analysis-reply]"));
    document.querySelector<HTMLButtonElement>(card(id) + " .shiftEntry")?.click();
    await wait(() => !document.querySelector(card(id) + " .shiftEntry"));
  }
  async function openRecord() {
    const toggle = document.querySelector<HTMLButtonElement>(card(first) + ' .moreCase[aria-expanded="false"]');
    if (toggle) {
      toggle.click();
      await wait(() => !!document.querySelector(card(first) + " .caseRecord")?.checkVisibility());
    }
  }
  const recheck = () => document.querySelector<HTMLButtonElement>(card(first) + ' [data-investigate="' + first + '"]:enabled');
  const ready = (b: Board) => b.assignments?.state === "ready" && b.assignments.count === 2;
  const replay = (b: Board) => observe("repeat poll", next => ready(next) && next.jira_at > b.jira_at);
  async function observe(label: string, check: (b: Board) => boolean) {
    for (let n = 0; n < 300; n++) {
      const b = await read();
      if (check(b)) return b;
      if (n === 299 || (!b.model.initial_paused && Object.values(b.cases).some(c => c.sessions.standard?.state === "blocked" && !c.sessions.standard.issue?.text.startsWith("AI 初版回覆｜尚未驗證") && !memoryReference(c.sessions.standard.issue?.text) && !terminal(c.sessions.standard.issue?.text)))) {
        const states = await Promise.all([first,second].map(async id => {
          const s = b.cases[id]?.sessions.standard;
          if (!s) return "absent";
          const v = await fetchText(id, s.generation).catch(() => null);
          return {state:s.state, generation:s.generation, receipt:v?.state ?? "unavailable",
            hasText:v?.parts?.some(p => p.length > 0) ?? false,
            phase:v?.progress?.failure_phase ?? v?.progress?.phase, reason:v?.progress?.reason};
        }));
        throw Error(label + " failed, " + b.model.status + " " + JSON.stringify(states));
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error(label);
  }
  if ((await read()).kuma) {
    const initial = await observe("Kuma desk assignments", b => b.assignments?.state === "ready");
    if (initial.cases[first]) {
      const {testShiftReplay} = await import("./testShiftReplay");
      return testShiftReplay(wait, observe, enter);
    }
    const alert = await observe("Kuma investigation", b => b.cases["KUMA-1"]?.sessions.standard?.state === "done");
    const session = alert.cases["KUMA-1"].sessions.standard;
    const result = "結帳探測異常，請核對服務狀態";
    if (session.runtime !== "OpenCode · watcher" || session.model !== "fixture/watcher-model" ||
        !session.turns[0]?.answer.includes(result) ||
        !session.turns[0].evidence.some(s => s.includes("checkout 目前狀態異常 (0)")))
      throw Error("Kuma investigation did not use OpenCode and the current metrics");
    await showDetails("KUMA-1");
    await wait(() => !!document.querySelector(card("KUMA-1"))?.textContent?.includes(result));
    const again = await observe("Kuma replay", b => b.sample > alert.sample);
    if (again.cases["KUMA-1"].sessions.standard.turns.length !== 1 || Object.keys(again.cases).length !== 1)
      throw Error("The same alert dispatched another investigation");
    return;
  }
  const initial = await observe("company assignments", ready);
  const invoke=window.__TAURI__.core.invoke;
  if(initial.cases[first]?.title==="Azure token 更新失敗") {
    // The last manual attempt receives no text. Only that failure survives
    // on the first Ticket when the fixture reopens this workspace.
    const restarted = (b: Board) => b.cases[first].sessions.standard.generation > b.cases[second].sessions.standard.generation + 3;
    const settled = await observe("normal final initial", b =>
      b.cases[second]?.sessions.standard?.state === "done" && !!b.cases[first]?.sessions.standard &&
      b.cases[first].sessions.standard.state === (restarted(b) ? "blocked" : "done"));
    checkReferenceEvidence(settled,second);
    if (restarted(settled)) {
      for(const id of [first,second]) {
        const v=await fetchText(id,settled.cases[id].sessions.standard.generation);
        if (id===first) {
          if(v.parts!==null || v.state!=="not_retained" || v.progress!==null || v.history_labels.length)throw Error("Old reply replaced an empty round");
        } else {
          if (v.state!=="saved" || !v.parts?.length || !v.progress?.finished || !v.parts.join("").includes(id))
            throw Error("Saved USER reply or tool status missing");
          await showDetails(id);
          await checkReplyPane(id,v.parts.join(""),wait);
        }
      }
      await replay(settled);return;
    }
    checkReferenceEvidence(settled,first);
    if((await fetchText(first,settled.cases[first].sessions.standard.generation)).state==="no_text")throw Error("Synthetic initial attempt returned no text");
    for(const id of [first,second]) {
      await showDetails(id);
      const original = await fetchText(id, settled.cases[id].sessions.standard.generation);
      const exact = original.parts?.join("");
      if (!exact) throw Error("Missing original after automatic investigation");
      await wait(()=>document.querySelector('[data-opencode-final="'+id+'"] [data-opencode-final-text]')?.textContent === exact);
      await checkReplyPane(id, exact, wait);
    }
    await showDetails(first);
    const selector='[data-opencode-final="'+first+'"]';
    const expected=[JSON.stringify({conclusion:first+" 服務延遲",evidence:[first+" 工單延遲",first+" 監控 231ms"],next:"回覆草稿（未送出）請提供影響時段"}),"{invalid JSON <script>INERT_PREVIEW</script> token=SYNTHETIC_LOCAL_PREVIEW\n简体  密码=SYNTHETIC_ONLY  12345678901234567890\t**原文** <>&\n"+"long final text ".repeat(1200),"","OPS-499 SYNTHETIC_FOREIGN_PREVIEW",JSON.stringify({conclusion:first+" 待核對的初判",evidence:Array.from({length:6},(_,n)=>"未取得的量測 "+n),next:"確認影響範圍"}),""];
    expected.splice(5, 0, "HTTP 403\n密碼已更新，token=SYNTHETIC_INCOMPLETE", "LDAP 初查。\nSYNTHETIC_INCOMPLETE");
    for(let n=0;n<expected.length;n++) {
      const priorGeneration=(await read()).cases[first].sessions.standard.generation;
      await openRecord();
      await wait(()=>!!recheck()?.checkVisibility());recheck()!.click();
      if(n===0) {
        await wait(()=>Array.from(document.querySelectorAll(selector+" [data-running]")).some(el=>Number(el.getAttribute("data-running"))>0));
        const running=await read();
        const active=await fetchText(first,running.cases[first].sessions.standard.generation);
        const other=await fetchText(second,running.cases[second].sessions.standard.generation);
        if(!active.progress || active.progress.finished || active.progress.elapsed_ms<=0 || !active.progress.tools.some(t=>t.running>0))throw Error("Slow tool progress not actually observed");
        if(!other.progress?.finished || other.progress.tools.some(t=>t.running>0) || (await fetchText(first,priorGeneration)).progress!==null)throw Error("Progress crossed cases or generations");
        await showDetails(second);
        const otherPanel=document.querySelector('[data-opencode-final="'+second+'"] [data-opencode-progress]');
        if(otherPanel?.getAttribute("data-progress-finished")!=="true")throw Error("Selected case shows another case's running state");
        await showDetails(first);
      }
      const done = await observe("normal final manual " + (n+1), b =>
        b.cases[first].sessions.standard?.state === (n===0 ? "done" : expected[n] ? "received" : "blocked") &&
        b.cases[first].sessions.standard.generation > priorGeneration && !b.model.question);
      const generation=done.cases[first].sessions.standard.generation;
      if((await fetchText(first,priorGeneration)).parts!==null)throw Error("Old round exposed the new answer");
      if(n===0) {
        checkReferenceEvidence(done,first,2);
        if(!done.cases[first].sessions.standard.turns.at(-1)!.answer.includes("REF_FORMAT_UNSUPPORTED/history"))
          throw Error("Reference evidence isolation lost");
      }
      if(n===3 && !done.cases[first].sessions.standard.issue?.text.startsWith("回覆已收到｜"))throw Error("Received text mislabeled as whole-run failure");
      if(n===4 && !done.cases[first].sessions.standard.issue?.text.startsWith("AI 初版回覆｜尚未驗證"))throw Error("Unmatched evidence was falsely verified");
      await showDetails(first);
      if(expected[n])await wait(()=>document.querySelector(selector+" [data-opencode-final-text]")?.textContent===expected[n]);
      else await wait(()=>!!document.querySelector(selector+" [data-opencode-final-empty]")?.textContent?.match(/沒有回覆|沒收到回覆/));
      if (!document.querySelector(".shiftPane " + card(first))) {
        document.querySelector<HTMLButtonElement>(card(first) + " .byline button")!.click();
      }
      await wait(() => !!document.querySelector(".shiftPane " + selector + (expected[n] ? " [data-opencode-final-text]" : " [data-opencode-final-empty]")));
      await checkReplyPane(first,expected[n],wait);
      const phase=await fetchText(first,generation);
      if(n===1 || n===3) {
        const kind=n===1 ? "length" : "content_filter";
        if(phase.completion!==kind)throw Error("Upstream incomplete finish lost");
        await wait(()=>!!document.querySelector(selector+' [data-opencode-completion="'+kind+'"]'));
        if(n===1) {
          if(!phase.source_failed)throw Error("Transport completion hid application failure");
          await wait(()=>!!document.querySelector(selector+" [data-opencode-source-failed]"));
        }
      }
      if(n===2 && (phase.state!=="no_text" || !done.cases[first].sessions.standard.issue?.text.startsWith("調查未完成｜NO_TEXT")))
        throw Error("Empty final misreported as dispatch failure");
      if (n===5 || n===6) {
        if (phase.state!=="received" || phase.completion!=="unconfirmed" || done.model.initial_replies?.includes(first))
          throw Error("Incomplete text lost or mislabeled as complete");
        await wait(()=>!!document.querySelector(selector+' [data-opencode-completion="unconfirmed"]'));
      }
      if(n===7 && phase.state!=="after_send")throw Error("Sent model failure misreported as pre-send");
      if((n===6 || n===7) && phase.progress?.reason!=="UPSTREAM_ERROR")throw Error("Observed model error missing structured reason");
      if(phase.progress && /SYNTHETIC_|desk_|OPS-|https?:|token|reasoning/.test(JSON.stringify(phase.progress)))throw Error("Progress contains raw data");
      if(n===1 && !phase.progress?.tools.some(t=>t.failed>0))throw Error("Application failure missing from tool progress");
      if(document.querySelector(card(first))?.textContent?.match(/本次沒有可顯示的安全 AI 回覆|開啟安全診斷後/))throw Error("Obsolete blanket rejection advice remains");
      if(n===1) {
        const v=await fetchText(first,generation);
        if(v.parts?.length!==2 || v.parts.join("")!==expected[n])throw Error("Multipart final changed");
        const panel=document.querySelector<HTMLElement>(selector+" .replyBody")!;
        if(panel.getBoundingClientRect().height>window.innerHeight*.5 || panel.scrollHeight<=panel.clientHeight)throw Error("Long final cannot scroll");
        panel.scrollTop=panel.scrollHeight;
        if(!panel.scrollTop)throw Error("Long final end unavailable");
      }
      if(document.querySelector(selector+" a,"+selector+" script"))throw Error("Final text executed markup");
      if(JSON.stringify(done).includes("SYNTHETIC_LOCAL_PREVIEW") || JSON.stringify(done).includes("SYNTHETIC_FOREIGN_PREVIEW"))throw Error("Raw text entered Board");
      const foreignView=await fetchText(second,generation);
      if(foreignView.parts!==null || foreignView.history_labels.length)throw Error("Wrong case/generation exposed text or references");
    }
    await replay(await read());return;
  }
  if (initial.model.analysis_engine !== "opencode" || !initial.config.auto || !initial.model.cloud_chat)
    throw Error("OpenCode and automatic Ticket investigation must be the company defaults");
  const provisional = (b: Board) => [first, second].every(id =>
    b.cases[id]?.sessions.standard?.issue?.text.startsWith("AI 初版回覆｜尚未驗證") || memoryReference(b.cases[id]?.sessions.standard?.issue?.text));
  const failed = (b: Board) => [first, second].every(id => terminal(b.cases[id]?.sessions.standard?.issue?.text));
  const dispatch = await observe("first dispatch", b => !!b.model.initial_paused || provisional(b) || failed(b) ||
    Object.values(b.cases).some(c => c.sessions.standard?.state === "done"));
  if (failed(dispatch) || (dispatch.model.initial_paused && Object.values(dispatch.cases).some(c => terminal(c.sessions.standard?.issue?.text)))) {
    for (const id of [first, second]) {
      const session = dispatch.cases[id]?.sessions.standard;
      if (!session?.issue) continue;
      await revealShiftHistory(wait);
      const selector = '.msg[data-line="agent-' + session.issue.chat_message + '"]';
      await wait(() => !!document.querySelector(selector)?.getClientRects().length);
      document.querySelector<HTMLButtonElement>(selector + " .shiftEntry")?.click();
      await wait(() => !!document.querySelector(selector)?.textContent?.match(/(調查未完成|回覆已收到)｜/));
      const receipt = await invoke<{history_labels:string[];state:string;parts:string[]|null;verified_quotes:unknown[]}>(
        "opencode_final_text",{id,generation:session.generation});
      if(receipt.history_labels.length || document.querySelector(selector+" [data-history-references]"))throw Error("Model-spoofed history labels were trusted");
      if(session.issue.received) {
        const item=dispatch.cases[id], msg=dispatch.agent.messages.find(m=>m.number===session.issue?.chat_message);
        if(!msg || msg.text!==session.issue.text || msg.evidence.length || msg.advice || msg.retry ||
           receipt.verified_quotes.length || session.draft || !item.review?.reason || item.review.draft ||
           item.review.at || item.prompt?.kind==="review" || item.contact || item.closed)
          throw Error("Mismatched tool target enabled evidence or review");
        const original=()=>document.querySelector(selector+" [data-opencode-final-text]");
        if(receipt.state==="not_retained") {
          if(receipt.parts!==null || original())throw Error("Mismatched tool response replayed after restart");
        } else {
          const expected=JSON.stringify({conclusion:"OPS-499 SYNTHETIC_FOREIGN_SENTINEL",history_labels:["ARCH-901"],
            evidence:["OPS-499 工單延遲",currentReadings(id)[1]],next:"確認影響範圍"});
          if(receipt.parts?.join("")!==expected)throw Error("Mismatched tool response lost its original");
          await wait(()=>original()?.textContent===expected && original()?.childElementCount===0);
        }
      }
      const adopted=document.querySelector(selector)?.cloneNode(true) as HTMLElement|undefined;
      adopted?.querySelectorAll("[data-opencode-final]").forEach(node=>node.remove());
      const text=adopted?.textContent ?? "";
      const status = session.issue.text.startsWith("回覆已收到｜") ? "received" : "blocked";
      if (!text.includes("階段：") || !text.includes("下一步：") || /SYNTHETIC_|OPS-499/.test(text) || session.turns.length || session.state !== status)
        throw Error("Unsafe/failed outcome missing or leaked");
    }
    await replay(dispatch);
    return;
  }
  if (dispatch.model.initial_paused) {
    const again = await replay(dispatch);
    const reserved = Object.values(again.cases).map(c => c.sessions.standard).filter(Boolean);
    if (!again.model.initial_paused || again.model.question || reserved.length !== 1 ||
        reserved[0].state !== "blocked" || reserved[0].turns.length)
      throw Error("Disconnected OpenCode did not pause subsequent investigations");
    return;
  }
  if ([first,second].some(id=>dispatch.cases[id]?.sessions.standard?.turns.at(-1)?.answer.startsWith(referenceAnswer))) {
    const mixed=await observe("mixed reference",b=>!b.model.question &&
      [first,second].every(id=>b.cases[id]?.sessions.standard?.state==="done"));
    for(const id of [second,first])await testReferenceEvidence(wait,read,showDetails,id);
    await replay(mixed);
    return;
  }
  if (provisional(dispatch)) {
    // Read the SOP before the history fixture explicitly starts a new turn.
    for (const id of [second, first]) {
      const detail = dispatch.cases[id].sessions.standard.issue?.text;
      if(detail === sample.receipt || (id === first && memoryReference(detail))) {
        await testReferenceRetention(wait,read,showDetails,id);
        continue;
      }
      const session = dispatch.cases[id].sessions.standard;
      const msg = dispatch.agent.messages.find(m => m.number === session.issue?.chat_message);
      const unavailable = msg?.text.includes("TOOL_RESULT_UNAVAILABLE");
      const isolated = unavailable || msg?.text.includes("[REF_FORMAT_");
      if (session.state !== "received" || session.turns.length || session.draft || !msg || msg.evidence.length || msg.retry || msg.advice ||
          msg.text !== session.issue?.text || !msg.text.includes(id + (isolated ? " 工單延遲" : " 服務延遲")))
        throw Error("Unverified Ticket was lost or promoted");
      await showDetails(id);
      if(unavailable) {
        const observed=await invoke<{progress:Progress|null;state:string}>("opencode_final_text",{id,generation:session.generation});
        if(observed.progress)await wait(()=>Array.from(document.querySelectorAll('[data-opencode-final="'+id+'"] [data-failed]')).some(el=>Number(el.getAttribute("data-failed"))>0));
        else if(observed.state!=="not_retained")throw Error("Missing source-failure progress without restart");
      }
      const code = unavailable ? "TOOL_RESULT_UNAVAILABLE" : id === first ? "REF_FORMAT_UNSUPPORTED/history" :
        msg.text.includes("REF_FORMAT_UNSUPPORTED/sop") ? "REF_FORMAT_UNSUPPORTED/sop" : "REF_FORMAT_UNCLASSIFIED/sop";
      if (isolated && (!msg.text.includes(code) || !msg.text.includes(id + " 監控 ") ||
          /回覆草稿（未送出）|可能引用他案|合成來源格式尚未支援|合成 SOP 尚未分類|合成來源暫停/.test(msg.text)))
        throw Error("Reference isolation lost current readings or exposed a draft/source");
      const referenceView = await invoke<{history_labels:string[];state:string}>("opencode_final_text",{id,generation:session.generation});
      const expectedLabels = referenceView.state !== "not_retained" && id === first && !isolated && msg.text.includes("歷史搜尋或 SOP") ? ["ARCH-901"] : [];
      if(JSON.stringify(referenceView.history_labels)!==JSON.stringify(expectedLabels))throw Error("Wrong history source binding or persisted label");
      if(expectedLabels.length) {
        await wait(()=>!!document.querySelector('[data-opencode-final="'+id+'"] [data-history-references]')?.textContent?.includes("ARCH-901"));
        const label=document.querySelector('[data-opencode-final="'+id+'"] [data-history-references]')!;
        if(!label.textContent?.includes("非本案證據") || label.querySelector("a") || label.textContent.includes("前例曾調整"))throw Error("History reference became content/link/evidence");
      }
      const marker = isolated ? code : msg.text.includes("本輪沒有成功") ? "本輪沒有成功" : msg.text.includes("未送出") ? "回覆草稿（未送出）請提供影響時段" : "6 則引用";
      await wait(() => !!document.querySelector(card(id))?.textContent?.includes(marker));
      await checkProvisional(id, msg.text);
      if (msg.text.includes("引文未核對")) {
        await wait(() => !!document.querySelector(card(id))?.textContent?.includes("引文未核對，不列為證據"));
        const received = await invoke<{parts:string[]|null;state:string}>("opencode_final_text", {id,generation:session.generation});
        if (received.parts) {
          await wait(() => Array.from(document.querySelectorAll('[data-opencode-final="'+id+'"] [data-opencode-final-text]'))
            .some(el => el.textContent === received.parts!.join("")));
          if (!received.parts.join("").includes("evidence")) throw Error("Missing original unmatched citations");
        } else if (received.state !== "not_retained") throw Error("Citation mismatch erased current original reply");
      }
      if (msg.text.includes("[初判]")) {
        const original = await invoke<{parts:string[]|null}>("opencode_final_text",{id,generation:session.generation});
        if (original.parts) {
          const exact = original.parts.join("");
          await wait(() => document.querySelector(card(id) + " [data-opencode-final-text]")?.textContent === exact);
          await checkReplyPane(id, exact, wait);
        }
      }
      if (msg.text.includes("## ")) {
        const reply = document.querySelector(card(id) + " .answerText");
        if (!reply?.querySelector("h2")?.textContent?.includes(id) ||
            !reply.querySelector("strong")?.textContent?.includes("第一代建議") ||
            !reply.querySelector("ul")?.textContent?.includes("未確認影響人數") ||
            !reply.textContent?.includes("Modify，尚未核對尖峰時間") ||
            !reply.querySelector("ol")?.textContent?.includes("請使用者提供時段"))
          throw Error("Markdown finding or first-generation assessment was lost");
      }
      const item = dispatch.cases[id];
      if (!item.review?.reason || item.review.at !== 0 || item.review.draft ||
          item.prompt?.kind === "review" || item.contact || item.closed ||
          document.querySelector(card(id) + " .reviewPanel"))
        throw Error("Unverified Ticket entered review or closed");
    }
    await replay(dispatch);
    return;
  }
  // The provider deliberately adds a fake history_labels field. The original
  // remains viewable, but only the two bound current observations are evidence.
  const assignment = ["token=SYNTHETIC_OUTPUT_SENTINEL","OPS-499 SYNTHETIC_FOREIGN_SENTINEL"].find(
    text=>[first,second].some(id=>dispatch.cases[id].sessions.standard?.turns[0]?.answer===text));
  if (assignment) {
    const ready = await observe("verified assignment", b => [first,second].every(id =>
      b.cases[id]?.sessions.standard?.state==="done" && b.cases[id].sessions.standard.turns.length===1));
    for (const id of [first,second]) {
      const item=ready.cases[id], session=item.sessions.standard;
      const evidence=currentReadings(id);
      const [turn]=session.turns;
      const msg=ready.agent.messages.find(m=>m.number===turn.chat_message);
      const observations=turn.evidence.filter(e=>!e.startsWith("Jira "+id+" · "));
      if(session.issue || session.draft || turn.answer!==assignment || turn.advice?.next!=="確認影響範圍" ||
         msg?.text!==assignment || msg.sent?.cases?.join()!==id || msg.retry || msg.topics.join()!==id ||
         JSON.stringify(msg.evidence)!==JSON.stringify(turn.evidence) ||
         JSON.stringify(observations)!==JSON.stringify(evidence.map(q=>"MCP OpenCode · "+q)) ||
         turn.evidence.some(e=>/ARCH-901|OPS-499/.test(e)) || item.prompt?.kind!=="review" ||
         item.review?.reason || item.review?.at || item.review?.draft || item.contact || item.closed || ready.pending.length)
        throw Error("Current answer or bound evidence changed");
      await showDetails(id);
      await wait(()=>document.querySelector(card(id)+' [data-part="conclusion"]')?.textContent===assignment &&
        evidence.every(q=>document.querySelector(card(id)+" .proofList")?.textContent?.includes(q)));
      const final=await invoke<{history_labels:string[];state:string;parts:string[]|null;verified_quotes:{text:string}[]}>(
        "opencode_final_text",{id,generation:session.generation});
      if(final.history_labels.length || document.querySelector(card(id)+" [data-history-references]"))
        throw Error("Unregistered history label was trusted");
      const original=()=>document.querySelector(card(id)+" [data-opencode-final-text]");
      const expected=JSON.stringify({conclusion:assignment,history_labels:["ARCH-901"],evidence,next:"確認影響範圍"});
      if(final.parts?.join("")!==expected || JSON.stringify(final.verified_quotes.map(q=>q.text))!==JSON.stringify(final.state==="saved"?[]:evidence))
        throw Error("Original response or verified quotes changed");
      await wait(()=>original()?.textContent===expected && original()?.childElementCount===0);
      await invoke("rendered",{step:id===first?250:251});
    }
    await replay(ready);
    return;
  }
  const restored = initial.cases[first].sessions.standard?.turns.length === 3;
  async function results(count: number) {
    const done = await observe("investigation " + count, b => ready(b) && !b.model.question &&
      [first, second].every(id => b.cases[id].sessions.standard?.state === "done" &&
        b.cases[id].sessions.standard.turns.length === (id === first ? count : 1)));
    if (done.model.queued.length || done.pending.length) throw Error("Unexpected queued work");
    for (const id of [first, second]) {
      const session = done.cases[id].sessions.standard;
      if (!session.agent_dispatch || session.runtime !== "OpenCode · watcher" || session.model !== "fixture/analyst" ||
          !["skill", "desk_ticket", "desk_monitor"].every(name => session.events.includes(name)))
        throw Error("Standard Ticket did not use OpenCode");
      await showDetails(id);
      const evidence = id + " 監控 " + (id === first ? "231" : "608") + "ms";
      for (const [index, turn] of session.turns.entries()) {
        const m = done.agent.messages.find(m => m.number === turn.chat_message);
        if (!m || m.sent?.cases?.join() !== id || !!m.sent.automatic !== (index === 0) ||
            !!turn.automatic !== (index === 0) ||
            m.text !== turn.answer || !turn.answer.includes(id + " 服務延遲") ||
            !turn.evidence.some(s => s.normalize("NFKC").replace(/\s+/g," ").includes(evidence)) ||
            !m.evidence.some(s => s.normalize("NFKC").replace(/\s+/g," ").includes(evidence)))
          throw Error("Missing or mixed evidence for " + id + " at " + index);
        const selector = '.msg[data-line="agent-' + m.number + '"]';
        await wait(() => !!document.querySelector(selector + " .proofList")?.textContent?.normalize("NFKC").replace(/\s+/g," ").includes(evidence));
        if (index === 0 && document.querySelector('.msg[data-line="agent-' + m.number + '-q"]'))
          throw Error("Automatic review displayed as operator input");
      }
      if (document.querySelectorAll(card(id)).length !== 1) throw Error("Duplicate Ticket " + id);
    }
    if (document.querySelector(".composer .ocRoute, [data-native-open]"))
      throw Error("Company Ticket still has a second investigation entry");
    await showDetails(first);
    return done;
  }
  const firstPass = await results(restored ? 3 : 1);
  await replay(firstPass);
  if (restored) {
    if (!firstPass.cases[first].contact?.next || firstPass.cases[second].contact || firstPass.pending.length)
      throw Error("Local registration did not survive company restart");
    const receipts = firstPass.agent.messages.filter(m => m.question === sample.questionReceipts.direct);
    if (receipts.length !== 2 || receipts.filter(m => m.sop).length !== 1)
      throw Error("Missing direct question receipts after restart");
    for (const m of receipts) {
      if (m.text !== sample.receipt || m.advice || m.retry || m.evidence.length || m.topics.length)
        throw Error("Unverified direct answer replayed after restart");
      const row = '.msg[data-line="agent-' + m.number + '"]';
      const saved=await invoke<{text:string}>("opencode_reply",{key:"agent-"+m.number});
      if(!saved?.text.includes(m.sop?"手冊建議先確認資料來源":"先確認受影響的服務與時間區間"))
        throw Error("Wrong direct answer after restart");
      await wait(() => document.querySelector(row + " [data-opencode-final-text]")?.textContent===saved.text);
    }
    return;
  }

  const {enableSafeDiagnostics, verifySafeDiagnostics} = await import("./testSafeDiagnostics");
  await enableSafeDiagnostics(wait);
  await showDetails(first);
  await openRecord();
  await wait(() => !!recheck()?.checkVisibility());
  const button = recheck()!;
  button.click();
  button.click();
  await results(2);
  await verifySafeDiagnostics(wait);
  await showDetails(first);
  async function ask(text: string) {
    const chat = document.querySelector<HTMLInputElement>(".composer input")!;
    const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled');
    enter(chat, text);
    await wait(() => chat.value === text && !!send());
    send()!.click();
    await wait(() => !chat.value);
  }
  const question = "請分析 OPS-401 延遲原因及影響";
  await ask(question);
  const last = await results(3);
  const follow=last.cases[first].sessions.standard.turns.at(-1)!;
  if (last.agent.messages.find(m=>m.number===follow.chat_message)?.question !== question)
    throw Error("The chat question did not reach the Ticket");

  const snapshot = (b: Board) => JSON.stringify([first, second].map(id => b.cases[id].sessions));
  for (const [text, expected, direct] of [
    ["比較 OPS-401 和 OPS-402 的延遲原因及影響", "尚無證據顯示兩起異常具有相同根因"],
    ["如何判斷服務延遲的影響範圍？", "先確認受影響的服務與時間區間", true],
    ["查 SOP", "手冊建議先確認資料來源", true],
    ["查狀態 OPS-401", ""],
  ] as const) {
    await ask(text);
    const b = await observe(text, next => !next.model.question && next.agent.messages.at(-1)?.question === text);
    const m = b.agent.messages.at(-1)!;
    if (snapshot(b) !== snapshot(last) || m.retry || !m.text.includes(expected) ||
        (text === "查 SOP" && !m.sop) || (!expected && (!m.case_status || m.sent)))
      throw Error("Unexpected analysis or Ticket mutation after " + text);
    await wait(() => !!document.querySelector('.msg[data-line="agent-' + m.number + '"]')?.textContent?.includes(expected));
    if (direct) {
      await checkDirectAnswer(m,wait);
      const gap = m.sop ? "尚未核對手冊版本" : "缺少受影響的時段";
      const step = m.sop ? "適用版本" : "影響範圍";
      if (!m.text.endsWith("\n\n待確認事項\n" + gap + "\n\n建議下一步\n1. 核對資料\n2. 確認 **" + step + "**"))
        throw Error("Direct answer changed before display");
    }
  }
  // Simulate the human steps on the synthetic company desk. This profile
  // has no Jira write tool. The local receipt must follow, never precede,
  // explicit registration and must not demand another investigation.
  const onFirst = (selector: string) => document.querySelector<HTMLButtonElement>(card(first) + " " + selector);
  await openRecord();
  const note = document.querySelector<HTMLTextAreaElement>(card(first) + " .reviewPanel label textarea");
  if (!note || (await read()).cases[first].contact) throw Error("Missing manual review or premature registration");
  enter(note, "測試環境已確認付款頁恢復");
  await wait(() => !!onFirst(".reviewPanel > button:enabled"));
  onFirst(".reviewPanel > button:enabled")!.click();
  await wait(() => !!onFirst(".recordReply:enabled"));
  const reviewed = (await read()).cases[first];
  if (!reviewed.review?.draft?.includes("付款頁恢復") || reviewed.contact || reviewed.closed)
    throw Error("Review mistook a local draft for a public reply");
  const originalLink = onFirst('.reviewPanel [data-jira="' + first + '"]');
  if (!originalLink || originalLink.disabled) throw Error("Missing Jira shortcut beside reviewed draft");
  originalLink.click();
  await wait(() => originalLink.dataset.state === "requested");
  const afterOpen = await read();
  if (afterOpen.cases[first].contact || afterOpen.pending.length ||
      afterOpen.cases[first].review?.draft !== reviewed.review.draft || snapshot(afterOpen) !== snapshot(last))
    throw Error("Opening a Ticket changed the draft, follow-up, outbox or investigations");
  onFirst(".recordReply:enabled")!.click();
  const tracked = await observe("local registration", b => !!b.cases[first].contact?.next);
  const daily = document.querySelector<HTMLButtonElement>(".dailyShortcut");
  if (!daily || daily.disabled) throw Error("Cannot open daily summary");
  daily.click();
  await wait(() => !!document.querySelector(".dailyReplies summary")?.textContent?.includes("回覆 · 1 張"));
  const after = await read();
  if (after.cases[first].closed || after.cases[second].contact || after.pending.length || after.model.question ||
      after.cases[first].contact?.at !== tracked.cases[first].contact?.at || snapshot(after) !== snapshot(last))
    throw Error("Daily summary changed a Ticket, duplicated a receipt or dispatched work");
}
