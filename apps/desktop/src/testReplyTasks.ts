import type { Board } from "./main";
import {revealShiftHistory} from "./testDisplayMode";

export async function testReplyTasks(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const ids = Array.from({length:12}, (_, i) => "FLW-" + (501 + i));
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const draft = "跨日未送出的問題";
  const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]')!;
  const shortcut = () => document.querySelector<HTMLButtonElement>(".nextSummary button.replyTasksShortcut");
  const total = (n: number) => shortcut()?.textContent?.trim() === "回覆後待辦 " + n + " 件";
  const row = (n: number) => document.querySelector<HTMLElement>(`.msg[data-line="agent-${n}"]`);
  const dailyShortcut = () => row(2)?.querySelector<HTMLButtonElement>(".dailyReplyTasks");
  const page = (n: number) => row(n)?.querySelector<HTMLElement>('.workOverview[data-query="reply_tasks"]');
  const link = (n: number, id: string) => page(n)?.querySelector<HTMLButtonElement>(`[data-topic="${id}"]`);
  const current = (id: string) => `.msg[data-current][data-case="${id}"] `;
  const button = (id: string, selector: string) =>
    document.querySelector<HTMLButtonElement>(current(id) + selector);
  const unchanged = async () => {
    const b = await read();
    if (JSON.stringify(b.cases) !== JSON.stringify(initial.cases) ||
        b.model.generation || b.model.question || b.model.queued.length || b.pending.length)
      throw Error("Looking up prior replies changed a case or dispatched work");
  };
  const submit = async (n: number, text: string) => {
    enterText(input, text);
    await wait(() => input.value === text && !send().disabled);
    send().click();
    await wait(() => !input.value && !!row(n));
  };
  const nextPage = async (n: number) => {
    const next = () => row(n - 1)?.querySelector<HTMLButtonElement>(".listPages button:enabled");
    await wait(() => next()?.textContent === "下一頁");
    next()!.click();
    await wait(() => !!page(n));
  };
  const check = (n: number, expected: string[], count: number) => {
    const list = page(n);
    const links = Array.from(list?.querySelectorAll<HTMLButtonElement>("[data-topic]") ?? []);
    if (!total(count) || list?.querySelector(".overviewNow b")?.textContent !== "目前共 " + count + " 件" ||
        !list.querySelector(".overviewNow span")?.textContent?.includes("今天以前登記 " + count + " 件") ||
        links.map(el => el.dataset.topic).join() !== expected.join())
      throw Error("Incorrect count or order on reply tasks page " + n + ", got " + list?.textContent);
    for (const el of links) {
      const c = initial.cases[el.dataset.topic!];
      const at = el.querySelector<HTMLTimeElement>(".replyRegistration time")?.dateTime;
      if (at !== new Date(c.contact!.at * 1000).toISOString() || el.querySelector(".replyInactive") ||
          !el.querySelector(".overviewAction")?.textContent?.includes(c.changed ? "重新查證" : "跟進時間已到") ||
          el.dataset.targetKind !== (c.changed ? "retry" : "follow_up"))
        throw Error("Incorrect registration time or action on " + c.id);
    }
  };
  const [retime, undo] = ids.slice(10);
  const checkRetained = (n: number) => {
    const later = link(n, retime), revoked = link(n, undo);
    if (!later?.querySelector(".replyInactive") || !later.querySelector(".replyRegistration time") ||
        !revoked?.querySelector(".replyInactive") || revoked.querySelector(".replyRegistration time") ||
        revoked.dataset.targetKind !== "draft")
      throw Error("Retimed or revoked reply still shown as active on page " + n);
  };

  if (!initial.config.advanced_ui) {
    await revealShiftHistory(wait);
    await wait(() => !!shortcut()?.getClientRects().length);
  }
  if (initial.agent.messages.length) {
    await wait(() => !!page(4) && !!page(7));
    if (input.value || !total(9) || [3, 6, 8].some(n => page(n)) ||
        document.querySelector(".messages")?.textContent?.includes("FLW-509"))
      throw Error("Reassignment exposed an old page, restored a draft or inflated the count");
    checkRetained(4);
    checkRetained(7);
    await submit(9, "已回覆的工單還有哪些要跟進？");
    check(9, ids.filter(id => !["FLW-509", retime, undo].includes(id)), 9);
    await unchanged();
    return;
  }

  const {testReplyChecks, testCommentReader} = await import("./testReplyChecks");
  testReplyChecks(initial, ids);
  await testCommentReader(initial, ids[0], wait);
  await submit(1, "等待更新");
  const waiting = Array.from(row(1)!.querySelectorAll<HTMLElement>(".workOverview [data-topic]"), el => el.dataset.topic);
  if (waiting.join() !== "FLW-510,FLW-511,FLW-512,FLW-513") throw Error("Waiting list scope changed");
  if (initial.config.advanced_ui) {
    await submit(2, "每日總結");
  } else {
    const today = document.querySelector<HTMLButtonElement>(".dailyShortcut");
    if (!today || today.disabled || !today.getClientRects().length)
      throw Error("Missing daily summary in simple view");
    today.click();
    await wait(() => !!row(2));
  }
  if (!row(2)?.querySelector(".dailyReplies summary")?.textContent?.includes("回覆 · 0 張"))
    throw Error("Prior-day reply counted as today's registration");
  await wait(() => !!dailyShortcut() && !dailyShortcut()!.disabled);
  if (!dailyShortcut()!.textContent?.includes("今天以前登記 12 件"))
    throw Error("Daily summary omitted work from earlier registrations");
  dailyShortcut()!.click();
  await wait(() => !!page(3));
  check(3, ids.slice(0, 10), 12);
  if (!link(3, "FLW-502")?.textContent?.includes("其他人新增公開留言"))
    throw Error("A new public comment on yesterday's reply lost its reason");
  await nextPage(4);
  check(4, ids.slice(10), 12);
  await submit(5, "查狀態 第 2 張");
  if (!row(5)?.querySelector(`.caseStatus[data-case="${undo}"]`))
    throw Error("Numbered lookup did not use page two of reply tasks");

  enterText(input, draft);
  await wait(() => input.value === draft && !!shortcut() && !shortcut()!.disabled);
  shortcut()!.click();
  await wait(() => !!page(6));
  check(6, ids.slice(0, 10), 12);
  link(6, ids[0])!.click();
  await wait(() => !!document.activeElement?.matches(current(ids[0]) + ".recheckCase"));
  button(ids[0], ".backToList")!.click();
  await wait(() => document.activeElement === link(6, ids[0]));
  await nextPage(7);
  check(7, ids.slice(10), 12);
  await unchanged();

  link(7, retime)!.click();
  await wait(() => !!document.activeElement?.matches(current(retime) + ".replyWait input"));
  const minutes = document.activeElement as HTMLInputElement;
  enterText(minutes, "30");
  await wait(() => minutes.value === "30" && !!button(retime, ".extendReply:enabled"));
  button(retime, ".extendReply")!.click();
  await wait(() => total(11) && !!link(7, retime)?.querySelector(".replyInactive"));
  button(retime, `.nextOverviewTask[data-next-id="${undo}"]`)!.click();
  await wait(() => !!document.activeElement?.matches(current(undo) + ".replyWait input"));
  button(undo, ".undoReply")!.click();
  await wait(() => total(10) && !!link(7, undo)?.querySelector(".replyInactive"));
  if (!dailyShortcut()?.textContent?.includes("今天以前登記 10 件"))
    throw Error("Daily shortcut kept removed reply tasks");
  if (button(undo, ".nextOverviewTask") || input.value !== draft)
    throw Error("Next task revisited a retimed reply or lost the draft");
  button(undo, ".backToList")!.click();
  await wait(() => document.activeElement === link(7, undo));
  checkRetained(4);
  checkRetained(7);
  // The revoked reply still has a valid draft, but it no longer belongs to this list.
  link(7, retime)!.click();
  await wait(() => !!document.activeElement?.matches(current(retime) + ".replyWait input"));
  if (button(retime, ".nextOverviewTask")) throw Error("Revoked reply offered as the next task");
  button(retime, ".backToList")!.click();
  await wait(() => document.activeElement === link(7, retime));
  page(7)!.querySelector<HTMLButtonElement>(".refreshOverview")!.click();
  await wait(() => !!page(8));
  check(8, ids.slice(0, 10), 10);
  if (row(8)?.querySelector(".listPages") || !input.isConnected || input.value !== draft)
    throw Error("Refresh retained a stale page or dropped the unsent question");
}
