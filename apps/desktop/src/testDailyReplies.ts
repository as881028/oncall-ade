import type { Board } from "./main";

export async function testDailyReplies(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const first = !initial.agent.messages.length;
  const reassigned = initial.cases["RPL-110"].assignee !== "demo";
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const draft = "回覆清單未送出的提問";
  if (input.value) throw Error("Restored an unsent question");
  enterText(input, draft);
  await wait(() => input.value === draft);
  if (first) {
    const daily = () => Array.from(document.querySelectorAll("button"))
      .find(b => b.getClientRects().length && b.innerText.includes("每日總結"));
    document.querySelector<HTMLButtonElement>(".moreTools")!.click();
    await wait(() => !!daily());
    daily()!.click();
  }

  const panel = () => document.querySelector<HTMLDetailsElement>('.msg[data-line="agent-1"] details.dailyReplies');
  await wait(() => !!panel());
  const list = panel()!;
  const summary = list.querySelector<HTMLElement>(":scope > summary")!;
  const count = (n: number) => summary.textContent?.includes("當日已登記外部回覆 · " + n + " 張");
  const rows = () => Array.from(list.querySelectorAll<HTMLElement>(".dailyReply"));
  const ids = () => rows().map(row => row.dataset.replyId!).sort();
  const row = (id: string) => list.querySelector<HTMLElement>(`.dailyReply[data-reply-id="${id}"]`);
  const pages = () => list.querySelectorAll<HTMLButtonElement>(".dailyReplyPages button");
  const draftIntact = () => input.isConnected && input.value === draft;
  const waiting = Array.from({length:10}, (_, i) => "RPL-" + (100 + i)).slice(first ? 0 : 2);
  const due = [...(first ? [] : ["RPL-100"]), ...(reassigned ? [] : ["RPL-110"])];
  const expected = [...waiting, ...due, "RPL-111", "RPL-112"].sort();
  if (!count(expected.length) || !summary.textContent?.includes("待跟進 " + due.length) ||
      !summary.textContent.includes("需再確認 1"))
    throw Error("Incorrect count in daily summary: " + summary.textContent);
  if (!list.open) summary.click();
  await wait(() => list.open && rows().length === 10);
  const head = ids();
  if (rows().slice(0, due.length + 1).some(el => !["due", "changed"].includes(el.dataset.state!)) ||
      pages().length !== 2 || !pages()[0].disabled || pages()[1].disabled)
    throw Error("Follow-up and changed tickets should precede waiting tickets");
  pages()[1].click();
  await wait(() => rows().length === expected.length - 10);
  if ([...head, ...ids()].sort().join() !== expected.join() || !pages()[1].disabled || pages()[0].disabled)
    throw Error("Missing, duplicated, unregistered, revoked or reassigned daily reply");
  pages()[0].click();
  await wait(() => ids().join() === head.join());

  const filter = async (state: string, expectedIds: string[]) => {
    list.querySelector<HTMLButtonElement>(`.dailyReplyFilters button[data-filter="${state}"]`)!.click();
    await wait(() => ids().join() === expectedIds.join());
    if (rows().some(el => el.dataset.state !== state) || /未送出的草稿|原始證據/.test(list.textContent!))
      throw Error("Wrong state or private text in " + state);
    for (const id of expectedIds) {
      const contact = initial.cases[id].contact!;
      const actual = Array.from(row(id)!.querySelectorAll("time"), el => el.dateTime);
      const times = state === "waiting" ? [contact.at, contact.next!] : [contact.at];
      if (actual.join() !== times.map(t => new Date(t * 1000).toISOString()).join())
        throw Error("Wrong registration time or follow-up deadline on " + id);
    }
  };
  const current = (id: string) => document.querySelector<HTMLElement>(`.msg[data-current][data-case="${id}"]`)!;
  const visit = async (id: string) => {
    const button = row(id)!.querySelector("button")!;
    button.click();
    await wait(() => !!document.activeElement?.matches(`.msg[data-current][data-case="${id}"] .replyWait input`));
    if (!draftIntact() || document.querySelector(".overviewActions")) throw Error("Lost the daily reply context");
    return button;
  };
  const back = async (id: string, anchor: HTMLElement) => {
    current(id).querySelector<HTMLButtonElement>(".backToDailyReplies")!.click();
    await wait(() => document.activeElement === anchor);
    if (!draftIntact() || !list.open) throw Error("Lost the summary or unsent question");
  };

  await filter("closed", ["RPL-112"]);
  await filter("changed", ["RPL-111"]);
  await filter("due", due);
  const dueButton = await visit(due[0]);
  await back(due[0], dueButton);
  await filter("waiting", waiting);
  const before = await read();
  if (JSON.stringify(before.cases) !== JSON.stringify(initial.cases))
    throw Error("Opening and navigating daily replies changed a ticket");

  if (first) {
    // Changing the state removes the active row from this filter. Its button
    // is gone, so return to the summary rather than a different ticket.
    await visit("RPL-100");
    const advance = Array.from(current("RPL-100").querySelectorAll<HTMLButtonElement>(".replyWait button"))
      .find(button => button.textContent === "提前跟進");
    if (!advance || advance.disabled) throw Error("Missing advance action");
    advance.click();
    await wait(() => ids().join() === waiting.slice(1).join());
    await back("RPL-100", summary);
    await visit("RPL-101");
    current("RPL-101").querySelector<HTMLButtonElement>(".undoReply")!.click();
    await wait(() => !!count(12) && ids().join() === waiting.slice(2).join());
    await back("RPL-101", summary);
    await filter("due", ["RPL-100", "RPL-110"]);
  }
  const after = await read();
  if (after.agent.messages.length !== 1 || after.model.generation || after.model.question ||
      after.model.queued.length || after.pending.length || !draftIntact())
    throw Error("Daily reply actions created work, a message, or lost the question");
}
