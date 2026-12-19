import type { Board } from "./main";

export async function testSchedule(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
) {
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const keys = (container: string) => Array.from(
    document.querySelectorAll<HTMLButtonElement>(container + " .scheduleJump"),
    el => el.dataset.case + "/" + el.dataset.kind,
  ).join(",");
  const all = "SC-101/compare,SC-102/follow_up,SC-101/reminder,SC-103/end";
  const panel = ".schedulePanel";
  const expected = [
    initial.model.follows["SC-101"].next, initial.cases["SC-102"].contact!.next,
    initial.cases["SC-101"].prompt!.until, initial.model.follows["SC-103"].until,
  ];
  const checkTimes = (container: string) => {
    const times = document.querySelectorAll<HTMLTimeElement>(container + " .scheduleWhen time[datetime]");
    if (times.length !== expected.length || Array.from(times).some((el, i) => Date.parse(el.dateTime) / 1000 !== expected[i]))
      throw Error("Schedule used the wrong deadline or included a comparison beyond expiry");
  };
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => button('.composer button[aria-label="送出追問"]');
  const draft = "排程測試草稿";
  const restarted = initial.agent.messages.length > 0;
  if (restarted) await wait(() => keys(".scheduleCard") === all);
  enterText(input, draft);
  await wait(() => !send().disabled);
  button(".scheduleToggle").click();
  await wait(() => keys(panel) === all);
  checkTimes(panel);
  if (!restarted) {
    const filter = (role: string) => button(panel + ' .scheduleFilter[data-role="' + role + '"]').click();
    filter("human");
    await wait(() => keys(panel) === "SC-102/follow_up,SC-101/reminder");
    filter("all");
    await wait(() => keys(panel) === all);
    filter("assistant");
    const assistant = "SC-101/compare,SC-103/end";
    await wait(() => keys(panel) === assistant);
    const compare = () => button(panel + ' .scheduleJump[data-case="SC-101"][data-kind="compare"]');
    compare().click();
    await wait(() => !document.querySelector(panel) &&
      !!document.activeElement?.closest('.msg[data-current][data-case="SC-101"]'));
    button(".backToSchedule").click();
    await wait(() => keys(panel) === assistant && document.activeElement === compare());
  }
  button(".scheduleToggle").click();
  await wait(() => !document.querySelector(panel));
  const after = await read();
  if (input.value !== draft || JSON.stringify(after.cases) !== JSON.stringify(initial.cases) ||
      JSON.stringify(after.model.follows) !== JSON.stringify(initial.model.follows) ||
      after.agent.messages.length !== initial.agent.messages.length)
    throw Error("Viewing schedules affected the draft, cases, tracking or conversation");
  if (!restarted) {
    enterText(input, "");
    await wait(() => send().disabled);
    enterText(input, "值班排程");
    await wait(() => input.value === "值班排程" && !send().disabled);
    send().click();
    await wait(() => input.value === "" && keys(".scheduleCard") === all);
  }
  checkTimes(".scheduleCard");
  if (restarted) {
    const card = ".scheduleCard";
    const reply = () => button(card + ' .scheduleJump[data-case="SC-102"]');
    button(card + ' .scheduleFilter[data-role="human"]').click();
    await wait(() => keys(card) === "SC-102/follow_up,SC-101/reminder");
    reply().click();
    await wait(() => !!document.activeElement?.closest('.msg[data-current][data-case="SC-102"]'));
    button(".backToSchedule").click();
    await wait(() => document.activeElement === reply() && keys(card) === "SC-102/follow_up,SC-101/reminder");
    button(card + ' .scheduleFilter[data-role="all"]').click();
    await wait(() => keys(card) === all);
    // Explicitly cancel only the reminder. Its independent comparison stays live.
    button('.toggleTasks[aria-expanded="false"]')?.click();
    const resume = () => button('.taskRow[data-task="SC-101"] .deferTask');
    await wait(() => !!resume());
    resume().click();
    await wait(() => keys(card) === "SC-101/compare,SC-102/follow_up,SC-103/end");
    if (input.value !== draft) throw Error("Live card refresh lost the draft");
  }
}
