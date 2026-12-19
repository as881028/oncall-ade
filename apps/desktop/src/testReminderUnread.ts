import type { Board } from "./main";

export async function testReminderUnread(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
) {
  const id = "RM-109";
  const update = initial.cases[id].update;
  const individual = initial.cases["RM-107"].signal?.owner === "RM-108";
  const draft = "單筆已讀未送出草稿";
  const composer = () => document.querySelector<HTMLInputElement>(".composer input")!;
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const digestRead = (key: string) => button(`.ackDigestCase[data-case="${key}"]:enabled`);
  const target = () => button(`.briefJump[data-target="${id}"]`);
  if (initial.cases["RM-107"].signal?.owner === "RM-106") {
    // Only RM-109 and RM-107 have expired reminders. The filter includes each
    // incident's other unread members as long as its expired reminder is unread.
    const jump = (key: string) => button(`.briefJump[data-target="${key}"]`);
    const next = () => button(".viewedChange .nextUnread");
    const seen = new Set<string>();
    const checkViewed = async (key: string) => {
      await wait(() => !!button(`.ackViewedCase[data-case="${key}"]:enabled`) &&
        !!document.activeElement?.matches(`.msg[data-current][data-case="${key}"] .recheckCase`));
      const board = await read();
      if (next() || composer().value !== draft || Object.values(board.cases).some(c =>
        c.update?.seq !== (seen.has(c.id) ? undefined : initial.cases[c.id].update?.seq)))
        throw Error("Filtered navigation skipped confirmation, changed unread state or lost the draft");
    };
    const mark = async (key: string) => {
      await checkViewed(key);
      button(".ackViewedCase")!.click();
      seen.add(key);
      await wait(() => !button(".ackViewedCase") &&
        button(".changesButton b")?.textContent === String(9 - seen.size));
    };
    const advance = async (key: string) => {
      await wait(() => !!next());
      if (next()!.dataset.target !== key || next()!.dataset.owner !== "RM-106")
        throw Error("Next unread did not follow the live reminder filter");
      next()!.click();
    };
    enterText(composer(), draft);
    await wait(() => !!button('.composer button[aria-label="送出追問"]:enabled'));
    button(".changesButton")!.click();
    await wait(() => !!button(".filterDue"));
    button(".filterDue")!.click();
    await wait(() => !!button('.filterDue[aria-pressed="true"]') &&
      document.querySelectorAll(".briefJump").length === 4 && !!target());
    target()!.click();
    await mark("RM-109");
    // RM-108 and the higher-severity RM-101 are now outside the filter.
    await advance("RM-106");
    await checkViewed("RM-106");
    button(".backToBrief")!.click();
    await wait(() => !!button('.filterDue[aria-pressed="true"]') &&
      !!jump("RM-106") && document.activeElement === jump("RM-106"));
    if (!jump("RM-107") || document.querySelectorAll(".briefJump").length !== 2)
      throw Error("Return lost the remaining incident or widened the due filter");
    jump("RM-106")!.click();
    await mark("RM-106");
    await advance("RM-107");
    await mark("RM-107");
    if (next() || composer().value !== draft) throw Error("Exhausted filter leaked another task or lost the draft");
    button(".backToBrief")!.click();
    await wait(() => !!jump("RM-108") && !!jump("RM-101") && !button(".filterDue"));
    return;
  }
  const open = async () => {
    button(".changesButton")!.click();
    await wait(() => document.querySelectorAll(".briefJump").length === 6);
    if (target()) throw Error("Lower priority reminder should be outside the first six groups");
  };
  if (individual && update && initial.agent.messages.length) {
    enterText(composer(), draft);
    await wait(() => !!button('.composer button[aria-label="送出追問"]:enabled'));
  }
  await open();
  if (!update) {
    if (button(".filterDue")) throw Error("Acknowledged reminder reappeared after restart");
    if (individual && (digestRead(id) || digestRead("RM-108") || !digestRead("RM-107") ||
        button(".changesButton b")?.textContent !== "7"))
      throw Error("Single read state did not survive restart");
    if (individual) {
      button(".moreGroups")!.click();
      await wait(() => !!button('.briefJump[data-target="RM-107"]')?.textContent?.includes("關聯 RM-108"));
    }
    return;
  }
  if (!initial.agent.messages.length) {
    button(".showHistory")!.click();
    await wait(() => !!button(".ackChanges")?.closest(".msg")?.textContent?.includes("稍後提醒到期"));
    return;
  }
  const checkFiltered = async () => {
    const count = individual ? 3 : initial.unified ? 2 : 1;
    await wait(() => !!target() && !!button('.filterDue[aria-pressed="true"]') &&
      document.querySelectorAll(".briefJump").length === count);
    if (initial.unified && (!button('.briefJump[data-target="RM-108"]') ||
        !button(".ackGroup")?.textContent?.includes("整組已讀") ||
        !document.querySelector(".dueFilter")?.textContent?.includes("同組其他未讀")))
      throw Error("Filtered group must include everyone affected by marking it read");
  };
  button(".filterDue")!.click();
  await checkFiltered();
  const events = target()!.querySelector(".briefEvents")!;
  if (!events.textContent?.includes("新派單") || !events.textContent.includes("稍後提醒到期") ||
      !Array.from(events.querySelectorAll<HTMLTimeElement>("time[datetime]"))
        .some(el => Date.parse(el.dateTime) / 1000 === update.reminder_due_at))
    throw Error("Reminder lost the original deadline or existing unread event");
  target()!.click();
  await wait(() => !!document.activeElement?.closest(`.msg[data-current][data-case="${id}"]`));
  if ((await read()).cases[id].update?.seq !== update.seq)
    throw Error("Opening the case acknowledged or changed its unread version");
  if (!initial.unified) {
    button(".ackViewedCase")!.click();
    await wait(() => !button(".ackViewedCase") && button(".changesButton b")?.textContent === "8");
    button(".backToBrief")!.click();
    await wait(() => !!button('.briefJump[data-target="RM-101"]') && !button(".filterDue"));
    return;
  }
  if (individual) {
    await wait(() => !!button(".backToBrief") && !!button(".ackViewedCase:enabled"));
    button(".backToBrief")!.click();
    await checkFiltered();
    if (document.activeElement !== target()) throw Error("Return lost selected case");
    button(`.ackCase[data-case="${id}"]`)!.click();
    await wait(() => button(".changesButton b")?.textContent === "8" && !button(".filterDue") &&
      !!button('.briefJump[data-target="RM-101"]'));
    const after = await read();
    if (after.cases[id].update || Object.values(after.cases).some(c =>
        c.id !== id && c.update?.seq !== initial.cases[c.id].update?.seq))
      throw Error("Filtered single read affected a different case");
    button(".moreGroups")?.click();
    await wait(() => !!button('.briefJump[data-target="RM-108"]'));
    const rest = button('.briefJump[data-target="RM-108"]')!.closest(".briefGroup")!;
    if (!rest.querySelector('.briefJump[data-target="RM-107"]') ||
        !rest.querySelector(".ackGroup")?.textContent?.includes("整組已讀") || composer().value !== draft)
      throw Error("Reading a member lost its siblings, group action or draft");
    button(".changesButton")!.click();
    await wait(() => !document.querySelector(".changePanel"));
    if (digestRead(id)) throw Error("Digest still offers to read an acknowledged version");
    digestRead("RM-108")!.click();
    await wait(() => button(".changesButton b")?.textContent === "7" && !digestRead("RM-108") &&
      !!digestRead("RM-107") && !!button(".ackChanges:enabled"));
    if (composer().value !== draft) throw Error("Single digest read lost draft");
    return;
  }
  await open();
  button(".filterDue")!.click();
  await checkFiltered();
  button(".ackGroup")!.click();
  await wait(() => button(".changesButton b")?.textContent === (initial.unified ? "7" : "8"));
}
