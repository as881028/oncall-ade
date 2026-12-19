import type { Board } from "./main";

export async function testWorkOverview(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const id = "OPS-111", other = "OPS-112";
  const current = '.msg[data-current][data-case="' + id + '"] ';
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]')!;
  const draft = "總覽中的未送出問題";
  const row = (n: number) => document.querySelector<HTMLElement>(`.msg[data-line="agent-${n}"]`);
  const page = (n: number) => row(n)?.querySelector<HTMLElement>(".workOverview");
  const link = (n: number, target = id) =>
    page(n)?.querySelector<HTMLButtonElement>(`.topicLinks [data-topic="${target}"]`);
  const deadline = (n: number) => link(n)?.querySelector("time")?.dateTime;
  const back = async (n: number) => {
    document.querySelector<HTMLButtonElement>(current + ".backToList")!.click();
    await wait(() => !!link(n) && document.activeElement === link(n));
  };
  const visit = async (n: number, selector: string) => {
    link(n)!.click();
    await wait(() => !!document.activeElement?.matches(current + selector));
  };
  const checkPage = (n: number, kind: string, updated: boolean) => {
    const ids = Array.from(page(n)!.querySelectorAll<HTMLElement>(".topicLinks [data-topic]"), el => el.dataset.topic);
    if (ids.join() !== (n === 6 ? [other, id] : [id, other]).join() ||
        !row(n)?.textContent?.includes("第 2/2 頁") || link(n)?.dataset.targetKind !== kind ||
        (link(n)?.dataset.updated === "true") !== updated || link(n, other)?.dataset.updated === "true")
      throw Error("Incorrect work overview order, page, action or change marker on message " + n);
  };
  const checkWaiting = (n: number, next: number, changed: boolean) => {
    checkPage(n, "follow_up", changed);
    if (deadline(n) !== new Date(next * 1000).toISOString() || !link(n)?.textContent?.includes("跟進") ||
        /建議轉回|核對轉回草稿|分鐘後跟進/.test(row(n)!.textContent!))
      throw Error("Stale return advice or countdown on message " + n);
  };
  const unchanged = async (before: Board) => {
    const after = await read();
    if (JSON.stringify(after.cases) !== JSON.stringify(before.cases) ||
        after.model.generation || after.model.question || after.model.queued.length || after.pending.length)
      throw Error("Navigation or refresh changed a case or started an investigation");
  };
  const second = "第二張可以轉回嗎？", firstStatus = "查狀態 第 1 張";
  const checkLookups = () => {
    const question = (n: number) => document.querySelector(`.mine .msg[data-line="agent-${n}-q"] > p`)?.textContent;
    if (question(7) !== second || question(8) !== firstStatus ||
        !row(7)?.querySelector(`.returnStatus[data-case="${id}"][data-state="waiting"]`) ||
        !row(8)?.querySelector(`.caseStatus[data-case="${other}"] [data-status-id="${other}"][data-target-kind="review"]`))
      throw Error("Wrong page-relative case, current state or original question");
  };

  if (initial.agent.messages.length) {
    await wait(() => !!link(6) && !!link(4) && !!link(2));
    if (document.querySelector(".messages")?.textContent?.includes("OPS-101") ||
        [1, 3, 5].some(n => !!page(n)) || page(4)?.dataset.legacy !== "true" || input.value)
      throw Error("Restart exposed a reassigned case, lost the legacy marker or restored an unsent draft");
    const next = initial.cases[id].contact!.next!;
    for (const n of [2, 4, 6]) checkWaiting(n, next, n !== 4);
    checkLookups();
    await visit(4, ".replyWait input");
    await back(4);
    await unchanged(initial);
    return;
  }

  const secondPage = async (n: number, expectedDraft = draft) => {
    const next = () => row(n - 1)?.querySelector<HTMLButtonElement>(".listPages button:enabled");
    await wait(() => next()?.textContent === "下一頁");
    next()!.click();
    await wait(() => !!link(n) && !!link(n, other));
    if (row(n - 1)?.querySelector(".listPages") || input.value !== expectedDraft)
      throw Error("Changing pages left old controls active or lost the draft");
  };
  const refresh = async (n: number, expectedDraft = draft) => {
    const before = await read();
    page(n)!.querySelector<HTMLButtonElement>(".refreshOverview")!.click();
    await secondPage(n + 2, expectedDraft);
    await unchanged(before);
  };

  enterText(input, "工作總覽");
  await wait(() => !send().disabled);
  send().click();
  await wait(() => !!page(1) && !input.value);
  enterText(input, draft);
  await wait(() => !send().disabled);
  await secondPage(2);
  checkPage(2, "review", false);
  await visit(2, ".reviewPanel textarea");
  await back(2);
  await unchanged(initial);

  await visit(2, ".reviewPanel textarea");
  enterText(document.activeElement as HTMLTextAreaElement, "使用者確認建置已恢復");
  const confirm = () => document.querySelector<HTMLButtonElement>(current + ".reviewPanel > button:enabled");
  await wait(() => !!confirm());
  confirm()!.click();
  await wait(() => link(2)?.dataset.targetKind === "draft");
  await back(2);
  checkPage(2, "draft", true);
  if (!link(2)?.textContent?.includes("核對轉回草稿")) throw Error("Missing current draft action");
  // Keep one page captured before approval and one captured while the draft was valid.
  await refresh(2);
  checkPage(4, "draft", false);
  await visit(2, ".proposal textarea");
  const minutes = document.querySelector<HTMLInputElement>(current + ".followupControls input")!;
  enterText(minutes, "15");
  const record = () => document.querySelector<HTMLButtonElement>(current + ".recordReply:enabled");
  await wait(() => minutes.value === "15" && !!record());
  record()!.click();
  await wait(() => link(2)?.dataset.targetKind === "follow_up");
  await back(2);
  const first = (await read()).cases[id].contact!.next!;
  for (const n of [2, 4]) checkWaiting(n, first, true);

  // Only a new query can reorder this page. A later retime must reach all three pages.
  // Reopening the same page changes which case "second" means. The draft
  // must stay on hold until the operator chooses to use the new numbers.
  enterText(input, second);
  await wait(() => input.value === second && !send().disabled);
  await refresh(4, second);
  const bind = () => document.querySelector<HTMLButtonElement>(".composer .pageChanged button");
  await wait(() => !!bind() && send().disabled);
  if (!bind()?.textContent?.includes("第 2 頁") || !bind()?.textContent?.includes(id))
    throw Error("No confirmation of changed list and target case");
  bind()!.click();
  await wait(() => !send().disabled && !bind() && input.value === second &&
    !!document.querySelector(".pageReference")?.textContent?.includes(id));
  enterText(input, draft);
  checkWaiting(6, first, false);
  await visit(6, ".replyWait input");
  enterText(document.activeElement as HTMLInputElement, "30");
  const extend = () => document.querySelector<HTMLButtonElement>(current + ".extendReply:enabled");
  await wait(() => !!extend() && document.querySelector<HTMLInputElement>(current + ".replyWait input")?.value === "30");
  extend()!.click();
  await wait(() => !!deadline(6) && deadline(6) !== new Date(first * 1000).toISOString());
  await back(6);
  const next = (await read()).cases[id].contact!.next!;
  if (next < first + 900 || input.value !== draft) throw Error("Follow-up edit or draft was lost");
  for (const n of [2, 4, 6]) checkWaiting(n, next, true);

  // Page two now starts with OPS-112. The previous two lists still start with OPS-111.
  const before = await read();
  const textNow = () => input.value;
  const sendText = async (text: string) => {
    enterText(input, text);
    await wait(() => textNow() === text && !send().disabled);
    send().click();
  };
  const error = () => document.querySelector('.warning[role="alert"]');
  const invalid = "第三張查狀態";
  await sendText(invalid);
  await wait(() => !!error() && !send().disabled);
  if (textNow() !== invalid || (await read()).agent.messages.length !== 6)
    throw Error("An invalid number discarded the question or opened another page's case");
  await sendText(second);
  await wait(() => !textNow() && !error() && !!row(7)?.querySelector(".returnStatus"));
  await sendText(firstStatus);
  await wait(() => !textNow() && !!row(8)?.querySelector(".caseStatus"));
  checkLookups();
  await unchanged(before);
}
