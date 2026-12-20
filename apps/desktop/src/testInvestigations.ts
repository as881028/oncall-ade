import type {Board} from "./main";

// Check the visible totals both before a query and alongside the live list.
export function checkResultBadge(total: number, work: number | "gap", within: ParentNode = document) {
  const buttons = within.querySelectorAll<HTMLButtonElement>(".chatTop .investigationResultsButton");
  const list = within.querySelector(".investigationResults");
  if (!total) {
    if (buttons.length || list) throw Error("A result shortcut remained without any completed investigation");
    return;
  }
  const badge = buttons[0];
  const expected = work === "gap" ? "來源待確認" : work ? "可處理 " + work + " 件" : "暫無待辦";
  const matches = (selector: string, text: string) => {
    const el = badge?.querySelector<HTMLElement>(selector);
    return el?.getClientRects().length && el.innerText.trim() === text;
  };
  if (buttons.length !== 1 || !matches(".resultTotal", "調查結果 " + total + " 份") ||
      !matches(".resultWork", expected) || badge.scrollWidth > badge.clientWidth + 1)
    throw Error("Expected a single result shortcut for " + total + " / " + expected + ", got " + badge?.innerText);
  if (list && (list.querySelectorAll(".resultGroup").length !== total ||
      list.querySelectorAll(".resultTasks [data-next-id]").length !== (work === "gap" ? 0 : work)))
    throw Error("Investigation list differs from the header " + badge.innerText);
}

export async function testInvestigations(
  until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
  done: (check: () => Promise<boolean>) => Promise<void>, rendered: (step:number) => Promise<void>,
  clear: boolean,
) {
  const question = "INV-101 目前進度如何？", draft = "接下來想問的調查細節";
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const local = () => !!document.querySelector(".composer .localMode");
  const send = () => button(".composer button.primary");
  const card = () => document.querySelector<HTMLElement>(".investigations")!;
  const count = () => button(".chatTop .investigationCount");
  const result = (id: string) => button('.investigationResults .investigationResult[data-result-id="' + id + '"]');
  const wait = async (step: string, condition: () => boolean) => {
    try { await until(condition); }
    catch { throw Error("Investigation list timeout at " + step); }
  };
  const submit = async (text: string) => {
    if (local() !== (text !== question)) throw Error("Unexpected composer mode for " + text);
    enterText(input, text);
    await wait("type " + text, () => input.value === text && !send().disabled);
    send().click();
    await wait("send " + text, () => !input.value && local());
  };
  const checkDraft = () => {
    if (local() || !input.isConnected || input.value !== draft)
      throw Error("Investigation lookup replaced the unsent question");
  };
  const checkResults = async (complete: boolean) => {
    const expected = complete ? clear ? "INV-103" : "INV-102,INV-103,INV-104" : "INV-102,INV-104";
    await wait("results " + expected, () => complete ? !!result("INV-103") : !!result("INV-102"));
    // Cancelling the check leaves the alert active. Its linked ticket is still waiting.
    const tasks = complete ? clear ? "INV-103" : "INV-102,INV-103" : "INV-102";
    const offered = Array.from(card().querySelectorAll<HTMLButtonElement>(".resultTasks [data-next-id]"),
      el => el.dataset.nextId).sort().join();
    if (offered !== tasks) throw Error("Unexpected shared investigation tasks " + offered);
    checkResultBadge(complete && !clear ? 2 : 1, tasks.split(",").length);
    const ids = Array.from(card().querySelectorAll<HTMLButtonElement>(".investigationResults .investigationResult"),
      el => el.dataset.resultId).sort().join();
    if (ids !== expected || document.querySelectorAll(".investigationResults").length !== 1 ||
        ((!clear || !complete) && (!result("INV-102").innerText.includes("已取消") || !result("INV-104").innerText.includes("共用"))) ||
        (complete && (!result("INV-103").innerText.includes("查證完成") || !result("INV-103").innerText.includes("待人工覆核"))) ||
        /INV-101|INV-105|改派工單|接下來想問/.test(card().outerHTML))
      throw Error("Incorrect investigation results or stale links for " + expected);
  };
  const visitResult = async (id: string) => {
    const link = result(id), row = '.msg[data-current][data-case="' + id + '"]';
    if (!link.innerText.includes(id) || !link.getClientRects().length) throw Error("Missing result " + id);
    link.click();
    await wait("open result " + id, () => !!document.activeElement?.closest(row));
    if (id === "INV-103" && !document.activeElement?.matches(".reviewPanel textarea"))
      throw Error("Result did not focus the review editor");
    button(row + " .returnInvestigation").click();
    await wait("return to result " + id, () => document.activeElement === link);
    checkDraft();
  };
  const checkRows = async (message: number, shared: boolean) => {
    const group = (id: string) => card().querySelector<HTMLElement>('.investigationGroup[data-owner="' + id + '"]')!;
    const ids = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>(".investigationJump"),
      el => el.dataset.investigationId).sort().join();
    const n = shared ? 2 : 1;
    await wait("groups " + n, () => !!document.querySelector('.msg[data-line="agent-' + message + '"] .investigations') &&
      !!count()?.innerText.includes("調查中 " + n + " 件") && card().querySelectorAll(".investigationGroup").length === n);
    if (document.querySelectorAll(".investigations").length !== 1 ||
        ids(card()) !== (shared ? "INV-102,INV-103,INV-104" : "INV-103") ||
        ids(group("INV-103")) !== "INV-103" || !group("INV-103").innerText.includes("等待執行") ||
        (shared && (ids(group("INV-102")) !== "INV-102,INV-104" || !group("INV-102").innerText.includes("等待執行"))) ||
        /INV-101|INV-105|改派工單|接下來想問/.test(card().outerHTML))
      throw Error("Incorrect grouping, status or scope in investigation list");
  };
  await wait("OpenCode mode", () => !!document.querySelector(".chatTop")?.textContent?.includes("主 Agent · OpenCode"));
  await submit(question);
  await done(async () => (await read()).model.status === "OpenCode 調查中");
  await submit("重查 INV-102");
  await submit("重查 INV-103");
  const queued = await read();
  button(".composer .leaveLocal").click();
  await wait("draft mode", () => !local());
  enterText(input, draft);
  await wait("two pending", () => input.value === draft && send().disabled && !!count() && !count().disabled);
  checkResultBadge(0,0);
  count().click();
  await checkRows(3, true);
  checkResultBadge(0,0);
  if (card().querySelector(".investigationResult")) throw Error("A pending case was presented as a result");
  checkDraft();
  for (const id of ["INV-104", "INV-102", "INV-103"]) {
    const link = button('.investigationJump[data-investigation-id="' + id + '"]');
    const row = '.msg[data-current][data-case="' + id + '"]';
    if (!link.innerText.includes(id) || !link.getClientRects().length) throw Error("Missing link for " + id);
    link.click();
    await wait("open " + id, () => !!document.activeElement?.closest(row));
    if (id === "INV-104" && (button(row + " .recheckCase")?.innerText !== "另行查證本單" ||
        document.activeElement === button(row + " .recheckCase"))) throw Error("Shared case suggested a duplicate check");
    button(row + " .returnInvestigation").click();
    await wait("return " + id, () => document.activeElement === link);
    checkDraft();
  }
  button(".composer .localToggle").click();
  await wait("local mode", local);
  await submit("調查清單");
  await checkRows(4, true);
  const viewed = await read();
  if (JSON.stringify(viewed.cases) !== JSON.stringify(queued.cases) || viewed.model.generation !== 2 ||
      viewed.model.question !== question || viewed.model.queued.length || viewed.pending.length)
    throw Error("Viewing investigations changed cases, dispatched work or interrupted the question");
  await submit("取消調查 INV-102");
  await checkRows(4, false);
  button(".composer .leaveLocal").click();
  await wait("resume draft", () => !local());
  checkDraft();
  await checkResults(false);
  await visitResult("INV-104");
  if (clear) {
    const beforeClear = await read();
    button(".clearResults").click();
    await wait("clear cancelled group", () => !card().querySelector(".investigationResults") && document.activeElement === card());
    await checkRows(4,false);
    checkResultBadge(0,0);
    const afterClear = await read();
    if (JSON.stringify(afterClear.cases) !== JSON.stringify(beforeClear.cases) ||
        JSON.stringify(afterClear.agent) !== JSON.stringify(beforeClear.agent) || afterClear.model.generation !== 2)
      throw Error("Clearing result shortcuts changed the investigation or conversation");
    checkDraft();
  }
  // Let the runner check the saved receipts before releasing the held chat.
  await rendered(5);
  await wait("accepted", () => card()?.querySelector(".investigationGroup .statusWork strong")?.textContent === "執行中");
  if (!clear) await checkResults(false);
  else checkResultBadge(0,0);
  const current = await read();
  if (current.model.executing?.[0] !== "INV-103" ||
      current.model.executing[1] !== current.cases["INV-103"].sessions.standard.generation)
    throw Error("Execution label did not match the accepted worker");
  button('.investigationJump[data-investigation-id="INV-103"]').click();
  const row = '.msg[data-current][data-case="INV-103"]';
  await wait("visit executing case", () => !!document.activeElement?.closest(row) &&
    !!document.querySelector<HTMLElement>(row)?.innerText.includes("查證執行中"));
  await rendered(6);
  await wait("remaining investigation finished", () => !count() &&
    !!card()?.innerText.includes("目前沒有進行中的案件調查") && !card().querySelector(".investigationGroup"));
  await checkResults(true);
  checkDraft();
  button(row + " .returnInvestigation").click();
  await wait("return after completion", () => document.activeElement === result("INV-103"));
  checkDraft();
  if (send().disabled || card().querySelector(".investigationJump"))
    throw Error("Completion left stale links or a locked composer");
  const before = await read();
  await visitResult("INV-103");
  await wait("results shortcut", () => !!button(".investigationResultsButton:enabled"));
  button(".investigationResultsButton").click();
  await wait("new results message", () => !!document.querySelector('.msg[data-line="agent-7"] .investigations'));
  await wait("jump to current task", () => !!document.activeElement?.matches(".firstResultTask"));
  await checkResults(true);
  if (count() || document.querySelectorAll(".investigations").length !== 1 ||
      document.querySelector('.msg[data-line="agent-4"] .investigationResult'))
    throw Error("A previous query kept a live results list");
  checkDraft();
  const after = await read();
  if (JSON.stringify(before.cases) !== JSON.stringify(after.cases) ||
      after.agent.messages.at(-1)?.question !== "調查結果" || after.model.generation !== 2 ||
      after.model.question || after.model.queued.length || after.pending.length)
    throw Error("Reading results changed a case, dispatched work or lost the receipt");
}

export async function testInvestigationsReopen(
  wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
) {
  await wait(() => !!document.querySelector('.msg[data-line="agent-7"] .investigations'));
  const b = await read();
  if (b.agent.messages.at(-1)?.question !== "調查結果" || b.model.generation !== 2 ||
      b.cases["INV-102"].sessions.standard.state !== "cancelled" ||
      b.cases["INV-103"].sessions.standard.state !== "done" ||
      document.querySelector(".investigationResult, .investigationResultsButton, .investigationCount, .investigationJump") ||
      document.querySelector<HTMLInputElement>(".composer input")?.value)
    throw Error("Restart restored a window-only result or lost the saved investigation records");
}
