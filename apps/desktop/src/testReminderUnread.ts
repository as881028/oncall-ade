import type { Board } from "./main";

export async function testReminderUnread(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
) {
  const id = "RM-109";
  const update = initial.cases[id].update;
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const target = () => button(`.briefJump[data-target="${id}"]`);
  const open = async () => {
    button(".changesButton")!.click();
    await wait(() => document.querySelectorAll(".briefJump").length === 6);
    if (target()) throw Error("Lower priority reminder should be outside the first six groups");
  };
  await open();
  if (!update) {
    if (button(".filterDue")) throw Error("Acknowledged reminder reappeared after restart");
    return;
  }
  if (!initial.agent.messages.length) {
    button(".showHistory")!.click();
    await wait(() => !!button(".ackChanges")?.closest(".msg")?.textContent?.includes("稍後提醒到期"));
    return;
  }
  const filter = async () => {
    button(".filterDue")!.click();
    await wait(() => !!target() && document.querySelectorAll(".briefJump").length === (initial.unified ? 2 : 1));
    if (initial.unified && (!button('.briefJump[data-target="RM-108"]') ||
        !button(".ackGroup")?.textContent?.includes("整組已讀") ||
        !document.querySelector(".dueFilter")?.textContent?.includes("同組其他未讀")))
      throw Error("Filtered group must include everyone affected by marking it read");
  };
  await filter();
  const events = target()!.querySelector(".briefEvents")!;
  if (!events.textContent?.includes("新派單") || !events.textContent.includes("稍後提醒到期") ||
      !Array.from(events.querySelectorAll<HTMLTimeElement>("time[datetime]"))
        .some(el => Date.parse(el.dateTime) / 1000 === update.reminder_due_at))
    throw Error("Reminder lost the original deadline or existing unread event");
  target()!.click();
  await wait(() => !!document.activeElement?.closest(`.msg[data-current][data-case="${id}"]`));
  if ((await read()).cases[id].update?.seq !== update.seq)
    throw Error("Opening the case acknowledged or changed its unread version");
  await open();
  await filter();
  button(".ackGroup")!.click();
  await wait(() => button(".changesButton b")?.textContent === (initial.unified ? "7" : "8"));
}
