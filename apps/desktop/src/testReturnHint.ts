import type { Board } from "./main";

export async function testReturnHint(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
) {
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const priority = () => button(".returnHint .returnPriority");
  const reason = () => priority()?.querySelector(".priorityReason")?.textContent ?? "";
  const summary = () => button(".returnHint .returnSummary");
  const composer = document.querySelector<HTMLInputElement>(".composer input")!;
  const draft = "返回提示未送出草稿";
  const mixed = !!initial.cases["RT-101"];
  const successive = initial.cases["RT-102"]?.signal?.owner === "RT-105";
  const count = mixed ? 5 : 2;
  const target = (id: string) => button(`.briefJump[data-target="${id}"]`);
  const expected = structuredClone(initial.cases);
  const checkState = async () => {
    const board = await read();
    if (composer.value !== draft || JSON.stringify(expected) !== JSON.stringify(board.cases) ||
        JSON.stringify(initial.agent) !== JSON.stringify(board.agent) || board.model.generation ||
        board.model.question || board.model.queued.length || board.pending.length)
      throw Error("Return navigation changed the draft, cases, conversation or dispatch state");
  };
  await wait(() => !!summary() && !!document.querySelector(".returnHint")?.textContent?.includes("未讀 " + count + " 筆"));
  enterText(composer, draft);
  await wait(() => !!button('.composer button[aria-label="送出追問"]:enabled'));
  if (initial.config.scenario === "return-expiry") {
    // A reminder that expires after an explicit read must reclaim the operator's attention.
    const id = "RT-103";
    const next = () => button(".viewedChange .nextUnread");
    summary()!.click();
    await wait(() => !!target(id));
    target(id)!.click();
    await wait(() => !!button('.ackViewedCase[data-case="RT-103"]:enabled'));
    button(".ackViewedCase")!.click();
    await wait(() => next()?.dataset.target === "RT-101");
    delete expected[id].update;
    await checkState();
    const offered = next()!;
    await wait(() => !!document.querySelector(".viewedChange")?.textContent?.includes("已有新異動"));
    if (offered.isConnected || next() || button(".ackViewedCase"))
      throw Error("Stale navigation survived a new unread version");
    button(".backToBrief")!.click();
    await wait(() => !!target(id)?.querySelector(".dueReason") && document.activeElement === target(id));
    const changed = (await read()).cases[id];
    if (changed.update?.reminder_due_at !== initial.cases[id].prompt?.until || changed.prompt?.until !== 0)
      throw Error("New deadline was lost when returning to the unread list");
    expected[id] = changed;
    await checkState();
    return;
  }
  if (mixed) {
    // The highest-severity task is already read. Among unread tasks the linked
    // retry outranks both its older owner and the most recent assignment.
    if (initial.cases["RT-101"].prompt?.kind !== "retry" || initial.cases["RT-100"].prompt?.kind !== "start")
      throw Error("Unexpected linked ticket prompts on startup");
    const chosen = () => priority()?.dataset.target === "RT-101" && priority()?.dataset.owner === "RT-100";
    await wait(chosen);
    const text = priority()!.textContent ?? "";
    if (!["RT-101", "需重新查證", "內容更新"].every(label => text.includes(label)) ||
        !reason().includes("同級優先重查") || document.querySelectorAll(".returnPriority").length !== 1)
      throw Error("Missing the selected ticket, unread change, current action or priority reason");
    button('.toggleTasks[aria-expanded="false"]')?.click();
    const defer = () => button('.taskRow[data-task="RT-101"] .deferTask');
    await wait(() => !!defer());
    defer()!.click();
    await wait(() => priority()?.dataset.target === "RT-100" && !!defer());
    if (!reason().includes("嚴重") || !priority()!.textContent?.includes("待查證"))
      throw Error("Deferring the linked retry left a stale action or priority reason");
    defer()!.click();
    await wait(chosen);
    if (!reason().includes("同級優先重查")) throw Error("Resuming did not restore the retry priority");
    priority()!.click();
    const next = () => button(".viewedChange .nextUnread");
    const ack = (id: string) => button(`.ackViewedCase[data-case="${id}"]:enabled`);
    const arrived = async (id: string) => {
      await wait(() => !document.querySelector(".returnHint, .changePanel") && !!ack(id) &&
        !!document.activeElement?.matches(`.msg[data-current][data-case="${id}"] .recheckCase`));
      if (next()) throw Error("Next unread offered before confirming " + id);
      await checkState();
    };
    const back = async (id: string) => {
      button(".backToBrief")!.click();
      await wait(() => !!target(id) && document.activeElement === target(id));
      await checkState();
    };
    await arrived("RT-101");
    if (successive) {
      // Only a deliberate acknowledgement may change the case snapshot. Keep the
      // current task focused until the operator explicitly chooses the next one.
      const confirm = async (id: string, pending: number) => {
        const before = document.activeElement;
        ack(id)!.click();
        await wait(() => !button(".ackViewedCase") && button(".changesButton b")?.textContent === String(pending));
        if (document.activeElement !== before ||
            !button(".backToBrief")?.closest(`.msg[data-current][data-case="${id}"]`))
          throw Error("Reading " + id + " moved away from the current task");
        delete expected[id].update;
        await checkState();
      };
      const advance = async (id: string, owner: string) => {
        await wait(() => next()?.dataset.target === id && next()?.dataset.owner === owner);
        if (!next()!.textContent?.includes(id) || !next()!.textContent?.includes("待查證"))
          throw Error("Next unread lacks the ticket or current action for " + id);
        next()!.click();
        await arrived(id);
      };
      await confirm("RT-101", 4);
      await advance("RT-100", "RT-100");
      await back("RT-100");
      if (target("RT-101")) throw Error("Read member resurfaced when returning to its incident");
      target("RT-100")!.click();
      await arrived("RT-100");
      await confirm("RT-100", 3);
      await advance("RT-102", "RT-105");
      await confirm("RT-102", 2);
      if (next()) throw Error("Deferred or closed unread was offered as the next task");
      button(".backToBrief")!.click();
      await wait(() => !!target("RT-103") && !!target("RT-104"));
    } else {
      await back("RT-101");
      const group = target("RT-101")!.closest(".briefGroup");
      if (!group?.contains(target("RT-100")) || group.querySelectorAll(".briefJump").length !== 2)
        throw Error("Returning lost the selected incident or its owner");
    }
  } else {
    if (priority()) throw Error("A deferred, closed or already-read case was recommended");
    summary()!.click();
    await wait(() => !!target("RT-103") && !!target("RT-104"));
  }
  if (document.querySelectorAll(".briefJump").length !== (successive ? 2 : count) || target("RT-105"))
    throw Error("Return navigation hid unread cases or included a read ticket");
  document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}));
  await wait(() => !document.querySelector(".changePanel, .returnHint"));
  await checkState();
}
