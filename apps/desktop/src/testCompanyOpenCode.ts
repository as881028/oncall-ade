import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";
import {checkDirectAnswer} from "./testPersonalOpenCode";

// Only entered by the isolated --company fixture. A fresh installation
// must deliver both results before the first simulated operator interaction.
export async function testCompanyOpenCode(
  wait: (test: () => boolean) => Promise<void>,
  read: () => Promise<Board>,
  enter: (el: HTMLInputElement | HTMLTextAreaElement, value: string) => void,
) {
  const first = "OPS-401", second = "OPS-402";
  const card = (id: string) => '.msg[data-current][data-case="' + id + '"]';
  async function showDetails(id: string) {
    await revealShiftHistory(wait);
    await wait(() => !!document.querySelector(card(id))?.getClientRects().length);
    await wait(() => !!document.querySelector(card(id) + " .shiftEntry") || !!document.querySelector(card(id) + " .answerText"));
    document.querySelector<HTMLButtonElement>(card(id) + " .shiftEntry")?.click();
    await wait(() => !document.querySelector(card(id) + " .shiftEntry"));
  }
  const recheck = () => document.querySelector<HTMLButtonElement>(card(first) + ' [data-investigate="' + first + '"]:enabled');
  const ready = (b: Board) => b.assignments?.state === "ready" && b.assignments.count === 2;
  const replay = (b: Board) => observe("repeat poll", next => ready(next) && next.jira_at > b.jira_at);
  async function observe(label: string, check: (b: Board) => boolean) {
    for (let n = 0; n < 300; n++) {
      const b = await read();
      if (check(b)) return b;
      if (n === 299 || (!b.model.initial_paused && Object.values(b.cases).some(c => c.sessions.standard?.state === "blocked" && !c.sessions.standard.issue?.text.startsWith("AI 初版回覆｜尚未驗證") && !c.sessions.standard.issue?.text.startsWith("調查未完成｜")))) {
        throw Error(label + " failed, " + b.model.status + " " + b.jira_error + " " + (b.agent.messages.at(-1)?.text ?? ""));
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
  const preview=await invoke<{available:boolean;enabled:boolean;parts:string[]|null}>("local_final_preview",{id:first,enabled:null});
  if(!preview.available && (preview.enabled || preview.parts!==null || document.querySelector("[data-final-preview-arm]")))throw Error("Flag-off preview was exposed");
  if(preview.available) {
    if(preview.enabled || preview.parts!==null || document.querySelector("[data-final-preview-text]"))throw Error("Preview was not off on startup");
    const settled=await observe("preview initial", b=>[first,second].every(id=>b.cases[id]?.sessions.standard?.state==="blocked"));
    if(settled.cases[first].sessions.standard.generation > settled.cases[second].sessions.standard.generation + 3) {await replay(settled);return;}
    await showDetails(first);
    const arm=document.querySelector<HTMLButtonElement>('[data-final-preview-arm="'+first+'"]');
    if(!arm || arm.disabled)throw Error("Missing local preview enable action");
    arm.click();
    await wait(()=>!!document.querySelector("[data-local-final-preview]"));
    const expected=[JSON.stringify({conclusion:first+" 服務延遲",evidence:[first+" 工單延遲",first+" 監控 231ms"],next:"回覆草稿（未送出）請提供影響時段"}),"{invalid JSON <script>INERT_PREVIEW</script> token=SYNTHETIC_LOCAL_PREVIEW\n"+"long final text ".repeat(1200),"","OPS-499 SYNTHETIC_FOREIGN_PREVIEW",JSON.stringify({conclusion:first+" 待核對的初判",evidence:Array.from({length:6},(_,n)=>"未取得的量測 "+n),next:"確認影響範圍"}),""];
    for(let n=0;n<expected.length;n++) {
      const priorGeneration=(await read()).cases[first].sessions.standard.generation;
      await wait(()=>!!recheck());recheck()!.click();
      const done=await observe("preview manual",b=>b.cases[first].sessions.standard?.state==="blocked" && b.cases[first].sessions.standard.generation>priorGeneration && !b.model.question);
      if(n===0 && !done.cases[first].sessions.standard.issue?.text.includes("REF_RESTRICTED"))throw Error("Reference isolation lost");
      if(n===4 && !done.cases[first].sessions.standard.issue?.text.startsWith("AI 初版回覆｜尚未驗證"))throw Error("Unmatched citations were falsely verified");
      if(n===1) {
        const receipt=await invoke<{parts:string[]|null}>("local_final_preview",{id:first,enabled:null});
        if(receipt.parts?.length!==2 || receipt.parts.join("")!==expected[n])throw Error("Multipart receipt was changed");
      }
      if(expected[n]) await wait(()=>document.querySelector("[data-final-preview-text]")?.textContent===expected[n]);
      else await wait(()=>!!document.querySelector("[data-final-preview-empty]"));
      if(n===1) {
        const panel=document.querySelector<HTMLElement>("[data-local-final-preview]")!;
        if(panel.getBoundingClientRect().height>window.innerHeight*.5 || panel.scrollHeight<=panel.clientHeight)throw Error("Long preview obscures the investigation controls");
        panel.scrollTop=panel.scrollHeight;
        if(panel.scrollTop===0)throw Error("Long preview cannot scroll to the end");
      }
      if(document.querySelector("[data-local-final-preview] a, [data-local-final-preview] script"))throw Error("Preview interpreted active content");
      if(JSON.stringify(done).includes("SYNTHETIC_LOCAL_PREVIEW") || JSON.stringify(done).includes("SYNTHETIC_FOREIGN_PREVIEW"))throw Error("Raw preview entered Board");
      const other=await invoke<{parts:string[]|null}>("local_final_preview",{id:second,enabled:null});
      if(other.parts!==null)throw Error("Cross-case preview disclosure");
      if(n===1) {
        await showDetails(second);
        await wait(()=>!document.querySelector("[data-local-final-preview]"));
        const lost=await invoke<{parts:string[]|null}>("local_final_preview",{id:first,enabled:null});
        if(lost.parts!==null)throw Error("Case switch did not clear preview");
        await showDetails(first);
        document.querySelector<HTMLButtonElement>('[data-final-preview-arm="'+first+'"]')!.click();
        await wait(()=>!!document.querySelector("[data-local-final-preview]"));
      }
      await showDetails(first);
    }
    document.querySelector<HTMLButtonElement>("[data-final-preview-disable]")!.click();
    await wait(()=>!document.querySelector("[data-local-final-preview]"));
    const cleared=await invoke<{parts:string[]|null;enabled:boolean}>("local_final_preview",{id:first,enabled:null});
    if(cleared.parts!==null || cleared.enabled)throw Error("Disable did not clear raw text");
    await replay(await read());
    return;
  }
  if (initial.model.analysis_engine !== "opencode" || !initial.config.auto || !initial.model.cloud_chat)
    throw Error("OpenCode and automatic Ticket investigation must be the company defaults");
  const provisional = (b: Board) => [first, second].every(id =>
    b.cases[id]?.sessions.standard?.issue?.text.startsWith("AI 初版回覆｜尚未驗證"));
  const failed = (b: Board) => [first, second].every(id => b.cases[id]?.sessions.standard?.issue?.text.startsWith("調查未完成｜"));
  const dispatch = await observe("first dispatch", b => !!b.model.initial_paused || provisional(b) || failed(b) ||
    Object.values(b.cases).some(c => c.sessions.standard?.state === "done"));
  if (failed(dispatch) || (dispatch.model.initial_paused && Object.values(dispatch.cases).some(c => c.sessions.standard?.issue?.text.startsWith("調查未完成｜")))) {
    for (const id of [first, second]) {
      const session = dispatch.cases[id]?.sessions.standard;
      if (!session?.issue) continue;
      await revealShiftHistory(wait);
      const selector = '.msg[data-line="agent-' + session.issue.chat_message + '"]';
      await wait(() => !!document.querySelector(selector)?.getClientRects().length);
      document.querySelector<HTMLButtonElement>(selector + " .shiftEntry")?.click();
      await wait(() => !!document.querySelector(selector)?.textContent?.includes("調查未完成｜"));
      const text = document.querySelector(selector)?.textContent || "";
      if (!text.includes("階段：") || !text.includes("下一步：") || /SYNTHETIC_|OPS-499/.test(text) || session.turns.length || session.state !== "blocked")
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
  if (provisional(dispatch)) {
    for (const id of [first, second]) {
      const session = dispatch.cases[id].sessions.standard;
      const msg = dispatch.agent.messages.find(m => m.number === session.issue?.chat_message);
      const unavailable = msg?.text.includes("TOOL_RESULT_UNAVAILABLE");
      const restricted = msg?.text.includes("[REF_RESTRICTED]");
      const isolated = restricted || unavailable || msg?.text.includes("[REF_FORMAT_");
      if (session.state !== "blocked" || session.turns.length || !msg || msg.evidence.length ||
          msg.text !== session.issue?.text || !msg.text.includes(id + (isolated ? " 工單延遲" : " 服務延遲")))
        throw Error("Unverified Ticket was lost or promoted");
      await showDetails(id);
      const code = restricted ? "REF_RESTRICTED" : unavailable ? "TOOL_RESULT_UNAVAILABLE" : id === first ? "REF_FORMAT_UNSUPPORTED/history" : "REF_FORMAT_UNCLASSIFIED/sop";
      if (isolated && (!msg.text.includes(code) || !msg.text.includes(id + " 監控 ") ||
          /回覆草稿（未送出）|可能引用他案|合成來源格式尚未支援|合成 SOP 尚未分類|合成來源暫停/.test(msg.text)))
        throw Error("Reference isolation lost current readings or exposed a draft/source");
      const marker = isolated ? code : msg.text.includes("本輪沒有成功") ? "本輪沒有成功" : msg.text.includes("未送出") ? "回覆草稿（未送出）請提供影響時段" : "6 則引用";
      await wait(() => !!document.querySelector(card(id))?.textContent?.includes(marker));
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
            !turn.evidence.some(s => s.includes(evidence)) || !m.evidence.some(s => s.includes(evidence)))
          throw Error("Missing or mixed evidence for " + id + " at " + index);
        const selector = '.msg[data-line="agent-' + m.number + '"]';
        await wait(() => !!document.querySelector(selector + " .proofList")?.textContent?.includes(evidence));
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
    return;
  }

  const {enableSafeDiagnostics, verifySafeDiagnostics} = await import("./testSafeDiagnostics");
  await enableSafeDiagnostics(wait);
  await showDetails(first);
  await wait(() => !!recheck());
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
  if (!last.cases[first].sessions.standard.turns.at(-1)?.question.includes(question))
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
      throw Error("Unexpected analysis or Ticket mutation after " + text + " " + m.text);
    await wait(() => !!document.querySelector('.msg[data-line="agent-' + m.number + '"]')?.textContent?.includes(expected));
    if (direct) checkDirectAnswer(m);
  }
  // Simulate the human steps on the synthetic company desk. This profile
  // has no Jira write tool. The local receipt must follow, never precede,
  // explicit registration and must not demand another investigation.
  const onFirst = (selector: string) => document.querySelector<HTMLButtonElement>(card(first) + " " + selector);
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
