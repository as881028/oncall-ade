import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";

// Both fixtures receive structured but ungrounded general and SOP replies.
// They must preserve Markdown instructions without turning them into evidence.
export async function checkDirectAnswer(m: Board["agent"]["messages"][number], wait:(check:()=>boolean)=>Promise<void>) {
  const row = document.querySelector('.msg[data-line="agent-' + m.number + '"]')!;
  const gap = m.sop ? "尚未核對手冊版本" : "缺少受影響的時段";
  const step = m.sop ? "適用版本" : "影響範圍";
  const expected = JSON.stringify({conclusion:m.sop?"手冊建議先確認資料來源":"先確認受影響的服務與時間區間",
    evidence:[], gaps:[gap], next:"1. 核對資料\n2. 確認 **"+step+"**"});
  const original=()=>row.querySelector<HTMLElement>("[data-opencode-final-text]");
  await wait(()=>!!original()?.getClientRects().length && original()?.textContent===expected);
  if (getComputedStyle(original()!).userSelect === "none" ||
      !original()!.dispatchEvent(new Event("copy", {bubbles:true,cancelable:true})))
    throw Error("Cannot select or copy the original OpenCode text");
  if (original()!.childElementCount || m.advice || m.evidence.length || m.topics.length || row.querySelector(".investigationBrief, .proofList") ||
      !row.textContent?.includes(gap) || row.querySelector("ol li")?.textContent !== "核對資料" ||
      row.querySelector("ol strong")?.textContent !== step)
    throw Error("Direct OpenCode instructions lost or shown as verified evidence");
}

// Only the isolated --personal fixture starts a personal UI test with AI on.
// The host fixture compares the actual model at the provider with SQLite.
export async function testPersonalOpenCode(
  poll: (check: () => boolean) => Promise<void>,
  read: () => Promise<Board>,
  enter: (input: HTMLInputElement, value: string) => void,
) {
  const id = "CI-3142";
  const initial = await read();
  if (initial.model.company || initial.model.analysis_engine !== "opencode" ||
      !initial.model.cloud_chat || initial.model.initial_queue?.length)
    throw Error("Personal OpenCode default or preview isolation is incorrect");

  const chat = () => document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled');
  const investigate = () => document.querySelector<HTMLButtonElement>('[data-investigate="' + id + '"]:enabled');
  const header = () => document.querySelector(".chatTop")?.textContent ?? "";
  async function wait(label: string, check: () => boolean) {
    try { await poll(check); }
    catch { throw Error("Timed out waiting for " + label + " (" + header() + ")"); }
  }
  async function observe(label: string, check: (b: Board) => boolean) {
    for (let n = 0; n < 300; n++) {
      const b = await read();
      if (!b.model.question && check(b)) return b;
      if (n === 299 || b.model.initial_paused || b.agent.messages.at(-1)?.retry)
        throw Error(label + " failed: " + b.model.status + " " + (b.agent.messages.at(-1)?.text ?? ""));
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error(label);
  }
  async function ask(question: string) {
    // A completed backend turn can still be shown as pending. Typing in that
    // interval deliberately creates a local command rather than an AI draft.
    await wait("chat before " + question, () => !!document.querySelector('.composer button[aria-label="送出追問"]'));
    enter(chat(), question);
    await wait("send " + question, () => chat().value === question && !!send());
    send()!.click();
    await wait("clear " + question, () => !chat().value);
    return observe(question, b => b.agent.messages.at(-1)?.question === question);
  }
  function page(name: string) {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>(".sidebar button"))
      .find(b => b.innerText.includes(name));
    if (!button) throw Error("Missing page " + name);
    button.click();
  }
  async function mode(value: "platform" | "opencode") {
    page("設定");
    await wait("mode menu", () => !!document.querySelector(".chatModel"));
    const selector = document.querySelector<HTMLSelectElement>(".chatModel")!;
    if (Array.from(selector.options, o => o.value).sort().join() !== "opencode,platform" ||
        selector.value === value) throw Error("Unexpected personal model selection");
    selector.value = value;
    selector.dispatchEvent(new Event("change", {bubbles:true}));
    await observe("mode " + value, b => b.model.cloud_chat === (value === "opencode"));
    page("值班對話");
    await wait("mode " + value, () => header().includes(value === "platform" ? "來源摘要" : "OpenCode"));
  }

  if (!header().includes("OpenCode") || document.querySelector(".composer .ocRoute"))
    throw Error("Main chat did not use the personal OpenCode route");
  for (const [text, answer] of [
    ["如何判斷服務延遲的影響範圍？", "先確認受影響的服務與時間區間"],
    ["查 SOP", "手冊建議先確認資料來源"],
  ]) {
    const last = (await ask(text)).agent.messages.at(-1)!;
    if (last.retry || !last.text.includes(answer) || (text === "查 SOP" && !last.sop))
      throw Error("Missing OpenCode analysis " + text + " " + last.text);
    await wait("reply " + text, () => !!document.querySelector('.msg[data-line="agent-' + last.number + '"]')?.textContent?.includes(answer));
    await checkDirectAnswer(last,poll);
  }

  async function verify(b: Board) {
    const session = b.cases[id].sessions.standard;
    const turn = session.turns.at(-1)!;
    if (session.state !== "done" || !session.agent_dispatch || session.runtime !== "OpenCode · watcher" ||
        !session.model?.startsWith("fixture/") || turn.automatic || !turn.chat_message ||
        !["skill", "desk_ticket", "desk_monitor"].every(name => session.events.includes(name)) ||
        !turn.answer.includes(id + " 服務延遲") || !turn.evidence.some(s => s.includes(id + " 監控 231ms")) ||
        !b.agent.messages.some(m => m.number === turn.chat_message && m.text === turn.answer))
      throw Error("Expected a single OpenCode result in the Ticket and chat");
    await wait("runtime " + session.model, () => document.querySelector('.msg[data-current][data-case="' + id + '"] [data-runtime]')
      ?.textContent === session.runtime + " · " + session.model);
  }
  await revealShiftHistory(poll);
  const preview = document.querySelector<HTMLButtonElement>('.messages [data-shift-id="' + id + '"]');
  if (!preview?.getClientRects().length || investigate())
    throw Error("Expected a compact initial result before opening the Ticket");
  preview.click();
  await wait("Ticket button", () => !!investigate()?.getClientRects().length);
  investigate()!.click();
  const result = await observe("Ticket button", b => !!b.cases[id].sessions.standard?.turns.at(-1)?.chat_message);
  await verify(result);
  const follow = await ask("請分析 CI-3142 延遲原因及影響");
  await verify(follow);
  if (follow.cases[id].sessions.standard.turns.at(-1)?.chat_message ===
      result.cases[id].sessions.standard.turns.at(-1)?.chat_message)
    throw Error("Chat follow-up did not reach the Ticket");
  await mode("platform");
  const local = await ask("查狀態 CI-3142");
  if (!local.agent.messages.at(-1)?.case_status) throw Error("Local status did not stay on device");
  await mode("opencode");

  page("設定");
  const assign = () => document.querySelector<HTMLButtonElement>(".previewAssignment:enabled");
  await wait("preview assignment", () => !!assign()?.getClientRects().length);
  assign()!.click();
  const fresh = "REL-4828";
  const b = await observe("automatic preview dispatch", b => !!b.model.initial_replies?.includes(fresh));
  const s = b.cases[fresh].sessions.standard;
  if (!s.agent_dispatch || s.state !== "received" || s.turns.length ||
      b.agent.messages.filter(m => m.sent?.automatic && m.sent.cases?.[0] === fresh).length !== 1)
    throw Error("Expected one automatic plain-text answer, without invented evidence");
  const link = () => document.querySelector<HTMLButtonElement>('.messages [data-shift-id="' + fresh + '"]');
  await wait("completed assignment message", () => !!link()?.getClientRects().length && link()?.textContent === "查看詳情");
  const sentence = link()!.closest(".shiftSentence")!.textContent!;
  if (sentence !== "REL-4828 · 部署新版後，測試環境仍顯示舊版有回覆草稿了。查看詳情")
    throw Error("Unexpected assignment message " + sentence);
  link()!.click();
  const reply = () => document.querySelector('.shiftPane .customerReply[data-opencode-final="' + fresh + '"]');
  await wait("automatic USER reply", () =>
    reply()?.querySelector("[data-opencode-final-text]")?.textContent === "您好，測試環境目前仍顯示舊版。\n我們正在確認部署進度。");
  if (!reply()?.querySelector("details.proofList:not([open])")?.checkVisibility() ||
      reply()?.querySelector(".copyReply")?.checkVisibility() ||
      !reply()?.querySelector(".replyNext")?.textContent?.includes("先確認對方現在能不能正常使用") ||
      document.querySelector(".shiftPane [data-investigate]")?.checkVisibility())
    throw Error("The initial answer must show a next step, with draft and evidence collapsed");
  reply()!.querySelector<HTMLButtonElement>(".draftToggle")!.click();
  await wait("expand draft",()=>!!reply()?.querySelector(".copyReply")?.checkVisibility());
  const log=reply()!.querySelector<HTMLDetailsElement>("details.proofList")!;
  if (log.querySelector("summary")?.textContent!=="查詢紀錄") throw Error("Unexpected query summary");
  log.querySelector("summary")!.click();
  await wait("tool results without invented citations",()=>!!log.querySelector('[data-opencode-tool-category="read_only_tool"]')?.checkVisibility()
    && log.textContent!.includes("已回傳 2 次") && !log.querySelector(".proofRow"));
  document.querySelector<HTMLButtonElement>('.shiftPane [aria-label="關閉詳情"]')!.click();
  await wait("close preview", () => !document.querySelector(".shiftPane"));
  document.querySelector<HTMLButtonElement>('[data-shift-group="mine"]')!.click();
  await wait("select new assignment", () => !!document.querySelector('.shiftPicker [data-shift-id="' + fresh + '"]'));
  const item = document.querySelector<HTMLButtonElement>('.shiftPicker [data-shift-id="' + fresh + '"]')!;
  item.click();
  await wait("selection", () => !!document.querySelector('.shiftAnswer[data-case-id="' + fresh + '"] .shiftDetails'));
  const answer=document.querySelector('.shiftAnswer[data-case-id="' + fresh + '"]')!;
  if (answer.textContent?.split("先確認對方現在能不能正常使用").length !== 2)
    throw Error("Missing or repeated reminder to check actual service status");
  const after = await read();
  if (after.cases[fresh].sessions.standard.generation !== s.generation || after.model.question ||
      !after.agent.messages.at(-1)?.case_status)
    throw Error("The picker dispatched a second investigation of a delivered USER reply");
}
