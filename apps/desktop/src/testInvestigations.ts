import type {Board} from "./main";

export async function testInvestigations(
  until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
  done: (check: () => Promise<boolean>) => Promise<void>, rendered: (step:number) => Promise<void>,
) {
  const question = "INV-101 目前進度如何？", draft = "接下來想問的調查細節";
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const local = () => !!document.querySelector(".composer .localMode");
  const send = () => button(".composer button.primary");
  const card = () => document.querySelector<HTMLElement>(".investigations")!;
  const count = () => button(".chatTop .investigationCount");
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
  await wait("subscription mode", () => !!document.querySelector(".chatTop")?.textContent?.includes("使用額度"));
  await submit(question);
  await done(async () => (await read()).model.status === "ChatGPT 查證中");
  await submit("重查 INV-102");
  await submit("重查 INV-103");
  const queued = await read();
  button(".composer .leaveLocal").click();
  await wait("draft mode", () => !local());
  enterText(input, draft);
  await wait("two pending", () => input.value === draft && send().disabled && !!count() && !count().disabled);
  count().click();
  await checkRows(3, true);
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
  // Let the runner check the saved receipts before releasing the held chat.
  await rendered(5);
  await wait("accepted", () => card()?.querySelector(".statusWork strong")?.textContent === "執行中");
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
  checkDraft();
  button(row + " .returnInvestigation").click();
  await wait("return after completion", () => document.activeElement === card());
  checkDraft();
  if (send().disabled || card().querySelector(".investigationJump"))
    throw Error("Completion left stale links or a locked composer");
}
