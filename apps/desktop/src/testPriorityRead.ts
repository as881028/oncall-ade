import type {Board} from "./main";

export async function testPriorityRead(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
  waitForTimer: (check: () => boolean) => Promise<void>,
) {
  const baseline = initial.config.scenario.endsWith("-baseline");
  const expires = initial.config.scenario.includes("-expiry");
  const primary = "PRD-100", sibling = "PRD-101", untouched = "PRD-102", owner = "PRD-103";
  const question = "只留在輸入框的問題";
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const ticket = (id: string) => '.recoveryTicket[data-ticket="' + id + '"] ';
  const editor = (id: string) => document.querySelector<HTMLTextAreaElement>(ticket(id) + ".reviewPanel label textarea");
  const link = (id: string) => '.firstTask [data-priority-id="' + id + '"]';
  const count = () => Number(button(".changesButton b")?.textContent);
  const note = (id: string) => "未確認筆記 " + id;
  const expected = structuredClone(initial.cases);
  const wait = async (step: string, condition: () => boolean) => {
    try { await until(condition); }
    catch { throw Error("Priority read timeout at " + step); }
  };
  const click = (selector: string) => {
    const target = button(selector);
    if (!target || target.disabled || !target.getClientRects().length)
      throw Error("Missing visible action " + selector);
    target.click();
  };
  const measure = async (action: () => Promise<void>) => {
    let clicks = 0;
    const record = () => { clicks++; };
    document.addEventListener("click", record, true);
    try { await action(); }
    finally { document.removeEventListener("click", record, true); }
    return clicks;
  };
  const checkState = async () => {
    const b = await read();
    if (JSON.stringify(expected) !== JSON.stringify(b.cases) || b.model.generation ||
        b.model.question || b.model.queued.length || b.pending.length || b.agent.messages.length !== 1)
      throw Error("Unexpected case change, message or dispatch");
  };

  await wait("shared recovery", () => !!editor(primary) && !!editor(sibling) && !!editor(untouched));
  if (initial.agent.messages.length) {
    await wait("restored card", () => !!button(".firstTaskJump") && !!button(link(untouched)));
    if (count() !== (baseline || expires ? 2 : 1) || button(link(primary))?.dataset.unread ||
        button(link(untouched))?.dataset.unread !== "true" ||
        !!button(link(sibling)) !== (baseline || expires) || editor(primary)!.value || editor(sibling)!.value || input.value)
      throw Error("Restart lost read state or restored a private edit");
    click(".firstTaskJump");
    await wait("revisit read task", () => document.activeElement === editor(primary));
    if (button(".ackPriority")) throw Error("Already read ticket presented another acknowledgement");
    await checkState();
    return [];
  }
  enterText(input, question);
  await wait("priority shortcut", () => input.value === question && !!button(".returnHint .askReturnPriority:enabled"));
  click(".returnHint .askReturnPriority");
  if (expires) {
    // Resume a delayed review. Its reminder fires while the operator is writing.
    const field = editor(primary)!;
    enterText(field, note(primary));
    await wait("delayed edit", () => button(link(primary))?.dataset.editKind === "review" &&
      button(".firstTaskJump")?.dataset.firstId === sibling);
    click(link(primary));
    await wait("before deadline", () => document.activeElement === field && !!button(".ackPriority"));
    field.setSelectionRange(1, 3);
    const old = button(".ackPriority")!;
    const alreadyRead = initial.config.scenario.endsWith("-after-read");
    if (alreadyRead) {
      click(".ackPriority");
      await wait("first receipt", () => count() === 2 && !!document.querySelector(".priorityReadDone"));
    }
    await waitForTimer(() => !!button(".refreshPriority"));
    if (old.isConnected || document.querySelector(".priorityReadDone, .priorityDetails, .ackPriority") ||
        document.activeElement !== field || field.selectionStart !== 1 || field.selectionEnd !== 3 ||
        field.value !== note(primary) || count() !== 3 || button(".firstTaskJump")?.dataset.firstId !== primary)
      throw Error("Expiry kept stale controls or moved the editor");
    const current = (await read()).cases[primary];
    if (current.update?.seq !== 4 || current.update.reminder_due_at !== initial.cases[primary].prompt?.until ||
        current.prompt?.until !== 0 || current.update.events.includes("Assigned") === alreadyRead)
      throw Error("The reminder did not advance the selected unread version");
    expected[primary].prompt!.until = 0;
    expected[primary].update = current.update;
    await checkState();
    click(".refreshPriority");
    await wait("check newest version", () => !!button(".ackPriority:enabled") &&
      !!document.activeElement?.matches(ticket(primary) + ".priorityDetails"));
    const details = document.activeElement!.textContent!;
    if (![primary, "關聯 " + owner, "稍後提醒到期"].every(s => details.includes(s)) ||
        details.includes("新派單") === alreadyRead || document.querySelector(".refreshPriority"))
      throw Error("Refreshed details do not match the latest version");
    await checkState();
    click(".ackPriority");
    await wait("new receipt", () => count() === 2 && !!document.querySelector(".priorityReadDone"));
    delete expected[primary].update;
    click(ticket(primary) + ".backToFirstTask");
    await wait("return to promoted ticket", () => document.activeElement === button(".firstTaskJump"));
    if (field.value !== note(primary) || input.value !== question) throw Error("Expiry lost unsent drafts");
    await checkState();
    return [];
  }
  await wait("three unread", () => count() === 3 && button(".firstTaskJump")?.dataset.firstId === primary &&
    [primary, sibling, untouched].every(id => button(link(id))?.dataset.unread === "true"));

  const visit = async (id: string) => {
    click(link(id));
    await wait("open " + id, () => document.activeElement === editor(id) && !!button(ticket(id) + ".backToFirstTask"));
    if (!editor(id)!.closest("details")?.open || editor(id)!.value)
      throw Error("Wrong sibling or stale editor");
    enterText(editor(id)!, note(id));
    await wait("editing " + id, () => button(link(id))?.dataset.editKind === "review");
    editor(id)!.setSelectionRange(1, 3);
    await checkState();
  };
  const acknowledge = async (id: string, remaining: number) => {
    const field = editor(id)!;
    if (baseline) {
      click(".changesButton");
      const selector = '.changePanel .ackCase[data-case="' + id + '"]';
      await wait("summary", () => !!button(selector + ":enabled"));
      const row = button(selector)!.closest(".briefRow")!;
      if (!row.textContent?.includes("新派單") || !row.textContent.includes(id) ||
          !row.closest(".briefGroup")?.querySelector(".briefGroupHead")?.textContent?.includes(owner))
        throw Error("Summary did not show the same update and linked alert");
      click(selector);
      await wait("summary read", () => count() === remaining && !button(selector));
      click(".changesButton");
      await wait("close summary", () => !document.querySelector(".changePanel"));
    } else {
      const update = ticket(id) + '.priorityUpdate[data-case="' + id + '"] ';
      const selector = update + '.ackPriority[data-case="' + id + '"]';
      await wait("inline " + id, () => !!button(selector + ":enabled"));
      const details = document.querySelector<HTMLElement>(update + ".priorityDetails");
      if (document.querySelectorAll(".priorityUpdate").length !== 1 ||
          document.querySelectorAll(".ackPriority").length !== 1 || !details?.getClientRects().length ||
          ![id, owner, id === primary ? "新派單" : "內容更新"].every(text => details.innerText.includes(text)) ||
          details.innerText.includes(untouched) || details.innerText.includes("未確認筆記"))
        throw Error("Wrong inline unread details on " + id);
      click(selector);
      await wait("inline read " + id, () => count() === remaining && !button(".ackPriority") &&
        !!document.querySelector(ticket(id) + ".priorityReadDone"));
      if (document.activeElement !== field || field.selectionStart !== 1 || field.selectionEnd !== 3)
        throw Error("Acknowledgement moved focus or changed the operator's selection");
    }
    delete expected[id].update;
    await checkState();
    if (!field.isConnected || field.value !== note(id) || input.value !== question ||
        button(link(id))?.dataset.unread || button(".firstTaskJump")?.dataset.firstId !== primary ||
        button(link(untouched))?.dataset.unread !== "true" ||
        (id === primary && button(link(sibling))?.dataset.unread !== "true") ||
        document.querySelectorAll(".backToFirstTask").length !== 1 || !button(ticket(id) + ".backToFirstTask"))
      throw Error("Reading one case disturbed the priority, another case or a private edit");
  };
  const back = async (id: string) => {
    click(ticket(id) + ".backToFirstTask");
    await wait("return " + id, () => !!button(link(id)) && document.activeElement === button(link(id)));
    if (document.querySelector(".priorityUpdate, .backToFirstTask") ||
        editor(id)?.value !== note(id) || !input.isConnected || input.value !== question)
      throw Error("Return left a stale action or discarded the draft");
  };
  // Start and end on the same priority recommendation, excluding how it was opened.
  const steps = [await measure(() => visit(primary)), await measure(() => acknowledge(primary, 2)),
    await measure(() => back(primary))];
  if (!baseline) {
    await visit(sibling);
    await acknowledge(sibling, 1);
    await back(sibling);
    if (editor(primary)?.value !== note(primary) || editor(untouched)?.value)
      throw Error("Sibling attribution changed after the second acknowledgement");
  }
  await checkState();
  return steps;
}
