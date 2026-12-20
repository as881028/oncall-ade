import type {Board} from "./main";

// Never click the pending counter. Only an actual interruption should leave a result link.
export async function testInterruptedQuestion(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
  done: (check: () => Promise<boolean>) => Promise<void>, rendered: (step: number) => Promise<void>,
) {
  const mode = initial.config.scenario;
  const question = "ASK-101 目前進度如何？", status = "查狀態 ASK-102";
  const rejected = mode === "interrupted-rejected", away = mode === "interrupted-case";
  const draft = rejected ? "還有哪些影響需要確認？" : "下一筆尚未送出的本機指令";
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const button = (selector:string) => document.querySelector<HTMLButtonElement>(selector);
  const result = () => button(".chatTop .questionResult");
  const pending = () => button(".chatTop .pendingQuestions");
  const row = (n:number) => document.querySelector<HTMLElement>(`.msg[data-line="agent-${n}"]`);
  const wait = async (step:string, check:()=>boolean) => {
    try { await until(check); }
    catch { throw Error(mode + " timeout at " + step); }
  };
  const send = async (value:string) => {
    enterText(input,value);
    await wait("compose", () => input.value === value && !!button(".composer button.primary:enabled"));
    button(".composer button.primary")!.click();
  };
  if (mode === "interrupted-reopen") {
    const reply = initial.agent.messages.at(-1)!;
    await wait("saved reply", () => !!row(reply.number)?.textContent?.includes("OpenCode 未取得本輪可核對的工具證據"));
    if (reply.question !== question || input.value || pending() || result() || initial.model.question_links)
      throw Error("Restart restored a temporary shortcut or draft");
    return;
  }
  await wait("test OpenCode", () => !!document.querySelector(".chatTop")?.textContent?.includes("主 Agent · OpenCode"));
  await send(question);
  await done(async () => (await read()).model.status === "OpenCode 調查中");
  await wait("local mode", () => !!pending() && !input.value && !!document.querySelector(".composer .localMode"));

  if (away) {
    button('.msg[data-current][data-case="ASK-102"] .byline button')!.click();
    await wait("other ticket", () => !!document.querySelector(".detail .hero small")?.textContent?.includes("ASK-102")
      && !pending()?.getClientRects().length);
  } else {
    await send(rejected ? draft : status);
    if (rejected) {
      await wait("rejection", () => !!document.querySelector('[role="alert"]')?.textContent?.includes("無法辨識本機指令"));
    } else {
      await wait("receipt", () => !input.value && !!row(1)?.querySelector('.caseStatus[data-case="ASK-102"]'));
      enterText(input,draft);
    }
    await wait("command draft", () => input.value === draft && !!button(".composer button.primary:enabled"));
    input.focus();
    input.setSelectionRange(2,5);
  }
  if (result()) throw Error("Shortcut appeared before completion");
  await rendered(4);
  await done(async () => !(await read()).model.question);
  const before = await read(), reply = before.agent.messages.at(-1)!;
  await wait("delayed reply", () => !pending() && !!row(reply.number)?.textContent?.includes("OpenCode 未取得本輪可核對的工具證據"));
  if (reply.question !== question || !reply.sent) throw Error("Lost the original question");
  if (away) {
    if (!document.querySelector(".detail .hero small")?.textContent?.includes("ASK-102"))
      throw Error("Reply displaced the other ticket");
    button("nav.sidebar > button")!.click();
    await wait("return to chat", () => !!result()?.getClientRects().length);
    return; // Leave the shortcut unconsumed for the restart test.
  }
  if (document.activeElement !== input || input.selectionStart !== 2 || input.selectionEnd !== 5 ||
      input.value !== draft) throw Error("Delayed reply disturbed the command draft");
  if (!rejected) {
    await wait("automatic shortcut", () => !!result()?.getClientRects().length);
    result()!.click();
    await wait("exact reply", () => !result() && document.activeElement === row(reply.number));
  }
  // Let two normal 400 ms refreshes pass. A rejected command must stay quiet.
  await new Promise(resolve => setTimeout(resolve,1000));
  const after = await read();
  if (result() || !input.isConnected || input.value !== draft ||
      JSON.stringify(after.agent) !== JSON.stringify(before.agent) ||
      JSON.stringify(after.cases) !== JSON.stringify(before.cases))
    throw Error("Unexpected shortcut, lost draft or changed conversation");
}
