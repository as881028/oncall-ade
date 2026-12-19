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
  const replyFirst = "SC-102/follow_up,SC-101/compare,SC-103/end";
  const replyLast = "SC-101/compare,SC-103/end,SC-102/follow_up";
  const panel = ".schedulePanel", card = ".scheduleCard";
  const edit = () => button(panel + ' .scheduleEdit[data-case="SC-101"]');
  const retime = (scope: string) => button(scope + ' .scheduleRetimer[data-case="SC-102"]');
  const early = (scope: string) => button(scope + ' .scheduleEarly[data-case="SC-102"]');
  const dialog = "dialog.reminderDialog[open]";
  const field = () => document.querySelector<HTMLInputElement>(dialog + " .reminderMinutes");
  const save = () => button(dialog + " .saveReminder");
  const filter = (role: string) => button(panel + ' .scheduleFilter[data-role="' + role + '"]').click();
  const openEditor = async () => {
    filter("human");
    await wait(() => keys(panel) === "SC-102/follow_up,SC-101/reminder");
    edit().focus();
    edit().click();
    await wait(() => !!field() && document.activeElement === field());
  };
  const checkActions = (container: string, due = false) => {
    for (const row of document.querySelectorAll(container + " .scheduleEntry")) {
      const reminder = row.querySelector('.scheduleJump[data-kind="reminder"]');
      for (const selector of [".scheduleEdit", ".scheduleResume"]) {
        const actions = row.querySelectorAll<HTMLButtonElement>(selector);
        if (actions.length !== Number(!!reminder) || (reminder && actions[0].dataset.case !== "SC-101"))
          throw Error("Only the SC-101 reminder should offer " + selector);
      }
      const followUp = row.querySelector('.scheduleJump[data-kind="follow_up"]');
      for (const selector of [".scheduleRetimer", ".scheduleEarly"]) {
        const offered = !!followUp && !(due && selector === ".scheduleEarly");
        const actions = row.querySelectorAll<HTMLButtonElement>(selector);
        if (actions.length !== Number(offered) || (offered && actions[0].dataset.case !== "SC-102"))
          throw Error("Unexpected availability of " + selector);
      }
    }
  };
  const expected = [
    initial.model.follows["SC-101"].next, initial.cases["SC-102"].contact!.next,
    initial.cases["SC-101"].prompt!.until, initial.model.follows["SC-103"].until,
  ];
  const checkTimes = (container: string, deadlines = expected) => {
    const times = document.querySelectorAll<HTMLTimeElement>(container + " .scheduleWhen time[datetime]");
    if (times.length !== deadlines.length || Array.from(times).some((el, i) => Date.parse(el.dateTime) / 1000 !== deadlines[i]))
      throw Error("Schedule used the wrong deadline or included a comparison beyond expiry");
  };
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => button('.composer button[aria-label="送出追問"]');
  const draft = "排程測試草稿";
  const restarted = initial.agent.messages.length > 0;
  // Third launch. Rebuild the live card and panel from the saved follow-up.
  if (restarted && initial.cases["SC-101"].prompt!.until === 0) {
    await wait(() => keys(card) === replyLast);
    button(".scheduleToggle").click();
    await wait(() => keys(panel) === replyLast);
    for (const scope of [card, panel]) {
      checkTimes(scope, [expected[0], expected[3], expected[1]]);
      checkActions(scope);
    }
    if (input.value || document.querySelector(dialog)) throw Error("A transient edit survived restart");
    return;
  }
  if (restarted) await wait(() => keys(".scheduleCard") === all);
  enterText(input, draft);
  await wait(() => !send().disabled);
  button(".scheduleToggle").click();
  await wait(() => keys(panel) === all);
  checkTimes(panel);
  checkActions(panel);
  if (restarted) {
    await openEditor();
    enterText(field()!, "0");
    await wait(() => save().disabled);
    field()!.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}));
    await wait(() => !document.querySelector(dialog) && !!edit() && document.activeElement === edit());
    checkTimes(panel, [expected[1], expected[2]]);
  } else {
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
  checkTimes(card);
  checkActions(card);
  if (restarted) {
    const reply = () => button(card + ' .scheduleJump[data-case="SC-102"]');
    button(card + ' .scheduleFilter[data-role="human"]').click();
    await wait(() => keys(card) === "SC-102/follow_up,SC-101/reminder");
    reply().click();
    await wait(() => !!document.activeElement?.closest('.msg[data-current][data-case="SC-102"]'));
    button(".backToSchedule").click();
    await wait(() => document.activeElement === reply() && keys(card) === "SC-102/follow_up,SC-101/reminder");
    button(card + ' .scheduleFilter[data-role="all"]').click();
    await wait(() => keys(card) === all);
    button(".scheduleToggle").click();
    await wait(() => keys(panel) === all);
    await openEditor();
    enterText(field()!, "2");
    await wait(() => !save().disabled && !!document.querySelector(dialog + " .reminderPreview")?.textContent?.includes("2 分鐘"));
    const before = Math.floor(Date.now() / 1000);
    save().click();
    await wait(() => !document.querySelector(dialog) && document.activeElement === edit() &&
      keys(panel) === "SC-101/reminder,SC-102/follow_up" &&
      keys(card) === "SC-101/reminder,SC-101/compare,SC-102/follow_up,SC-103/end");
    const changed = await read();
    const until = changed.cases["SC-101"].prompt!.until;
    if (until < before + 120 || until > Math.floor(Date.now() / 1000) + 120)
      throw Error("Rescheduling did not store a two-minute reminder");
    checkTimes(panel, [until, expected[1]]);
    checkTimes(card, [until, expected[0], expected[1], expected[3]]);
    const receipt = document.querySelector<HTMLTimeElement>(panel + " .scheduleResult time");
    if (!receipt || Date.parse(receipt.dateTime) / 1000 !== until)
      throw Error("Panel did not confirm the saved time");
    const baseline = structuredClone(initial.cases);
    baseline["SC-101"].prompt!.until = until;
    if (input.value !== draft || JSON.stringify(changed.cases) !== JSON.stringify(baseline) ||
        JSON.stringify(changed.model.follows) !== JSON.stringify(initial.model.follows))
      throw Error("Rescheduling affected the draft, tracking or unrelated case data");
    button(".scheduleToggle").click();
    await wait(() => !document.querySelector(panel));
    const cardEdit = () => button(card + ' .scheduleEdit[data-case="SC-101"]');
    cardEdit().click();
    await wait(() => !!field() && document.activeElement === field());
    enterText(field()!, "35");
    await wait(() => !save().disabled && field()?.value === "35");
    button(dialog + " .cancelReminder").click();
    await wait(() => !field() && document.activeElement === cardEdit());
    checkTimes(card, [until, expected[0], expected[1], expected[3]]);
    // Resume just the reminder from chat. Its independent comparison stays live.
    button(card + ' .scheduleResume[data-case="SC-101"]').click();
    await wait(() => keys(card) === "SC-101/compare,SC-102/follow_up,SC-103/end" &&
      !!document.querySelector(card + " .scheduleResult")?.textContent?.includes("SC-101 已回到待處理"));
    checkActions(card);
    checkTimes(card, [expected[0], expected[1], expected[3]]);
    if (input.value !== draft || document.querySelector(".backToSchedule") ||
        document.activeElement?.closest('.msg[data-current][data-case="SC-101"]'))
      throw Error("Resuming from chat lost the draft or navigated away");
    button('.toggleTasks[aria-expanded="false"]')?.click();
    const task = '.taskRow[data-task="SC-101"]';
    await wait(() => !!button(task + " .deferTask") && !document.querySelector(task + " .jumpTask time"));

    // Only the deadline and its revisions may change, including when advanced to now.
    baseline["SC-101"].prompt!.until = 0;
    const verifyReply = async (minutes: number, start: number) => {
      const board = await read();
      const next = board.cases["SC-102"].contact?.next;
      if (next == null || (minutes ? next < start + minutes * 60 ||
          next > Math.floor(Date.now() / 1000) + minutes * 60 : next !== 0))
        throw Error("Incorrect follow-up time for SC-102");
      const ticket = baseline["SC-102"];
      ticket.contact!.next = ticket.prompt!.until = next;
      ticket.review!.revision++;
      ticket.prompt!.revision++;
      if (JSON.stringify(board.cases) !== JSON.stringify(baseline) ||
          JSON.stringify(board.model.follows) !== JSON.stringify(initial.model.follows) ||
          input.value !== draft || document.querySelector(".backToSchedule"))
        throw Error("Changing the follow-up affected other case data, tracking, draft or navigation");
      return next;
    };
    const retimeReply = async (scope: string, minutes: number) => {
      retime(scope).click();
      await wait(() => !!field() && document.activeElement === field());
      const contact = baseline["SC-102"].contact!;
      const shown = Array.from(document.querySelectorAll<HTMLTimeElement>(dialog + " span time"),
        el => Date.parse(el.dateTime) / 1000);
      if (!shown.includes(contact.at) || (contact.next ? !shown.includes(contact.next) : shown.length !== 1))
        throw Error("Follow-up editor did not distinguish the recorded reply and the current deadline");
      enterText(field()!, "1441");
      await wait(() => save().disabled);
      enterText(field()!, String(minutes));
      await wait(() => !save().disabled && field()?.value === String(minutes) &&
        !!document.querySelector(dialog + " .reminderPreview time"));
      const start = Math.floor(Date.now() / 1000);
      save().click();
      await wait(() => !document.querySelector(dialog) && document.activeElement === retime(scope) &&
        !!document.querySelector(scope + " .scheduleResult time"));
      const next = await verifyReply(minutes, start);
      const receipt = document.querySelector<HTMLTimeElement>(scope + " .scheduleResult time")!;
      if (Date.parse(receipt.dateTime) / 1000 !== next) throw Error("Follow-up confirmation time differs");
      return next;
    };
    const soon = await retimeReply(card, 3);
    await wait(() => keys(card) === replyFirst);
    checkTimes(card, [soon, expected[0], expected[3]]);
    button(".scheduleToggle").click();
    await wait(() => keys(panel) === replyFirst);
    checkTimes(panel, [soon, expected[0], expected[3]]);
    filter("human");
    await wait(() => keys(panel) === "SC-102/follow_up");
    early(panel).focus();
    early(panel).click();
    await wait(() => !early(panel) && !early(card) && !!retime(panel) &&
      !!document.querySelector(panel + " .scheduleResult")?.textContent?.includes("SC-102"));
    await verifyReply(0, 0);
    for (const scope of [panel, card]) {
      const when = button(scope + ' .scheduleJump[data-case="SC-102"]')?.querySelector(".scheduleWhen");
      if (when?.querySelector("time") || !when?.textContent?.includes("現在"))
        throw Error("Advancing a follow-up must leave an actionable schedule entry");
      checkActions(scope, true);
    }
    const later = await retimeReply(panel, 14);
    await wait(() => keys(panel) === "SC-102/follow_up" && keys(card) === replyLast);
    checkTimes(panel, [later]);
    checkTimes(card, [expected[0], expected[3], later]);
    checkActions(panel);
    checkActions(card);
  }
}
