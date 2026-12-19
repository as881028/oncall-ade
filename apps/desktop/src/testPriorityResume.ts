import type {Board} from "./main";

export async function testPriorityResume(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const baseline = initial.config.scenario.endsWith("-baseline");
  const urgent = "RES-100", unread = "RES-101", edited = "RES-102", other = "RES-103";
  const draft = "中斷前改寫的回覆", question = "尚未送出的值班提問", note = "已核對建置恢復";
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const item = (id: string) => '.msg[data-current][data-case="' + id + '"] ';
  const field = (id: string, selector: string) =>
    document.querySelector<HTMLTextAreaElement>(item(id) + selector);
  const reply = () => field(edited, ".proposal textarea");
  const review = (id: string) => field(id, ".reviewPanel label textarea");
  const card = () => document.querySelector<HTMLElement>(".firstTask");
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const first = () => button(".firstTask .firstTaskJump")?.dataset.firstId;
  const link = (id: string) => '.firstTask [data-priority-id="' + id + '"]';
  const shortcut = '.resumeReply[data-reply-id="' + edited + '"]';
  const wait = async (step: string, check: () => boolean) => {
    try { await until(check); }
    catch { throw Error("Priority and interrupted work timeout at " + step); }
  };
  function click(selector: string) {
    const b = button(selector);
    if (!b || b.disabled || !b.getClientRects().length) throw Error("Missing action " + selector);
    b.click();
  }
  function checkCard(ids: string[], editedTicket = true) {
    const rows = Array.from(card()!.querySelectorAll<HTMLButtonElement>("[data-priority-id]"));
    if (rows.map(row => row.dataset.priorityId).sort().join() !== [...ids].sort().join() ||
        document.querySelectorAll(".firstTaskJump").length !== 1 || first() !== ids[0])
      throw Error("Wrong priority, missing or duplicate ticket in " + ids.join());
    for (const row of rows) {
      const id = row.dataset.priorityId!;
      const isUnread = id === unread || id === edited;
      const edit = id === edited && editedTicket ? "draft" : id === other ? "review" : undefined;
      if (!row.innerText.includes(id) || !row.getClientRects().length ||
          (row.dataset.unread === "true") !== isUnread || row.dataset.editKind !== edit)
        throw Error("Incorrect unread or edit marker on " + id);
    }
    if ([draft, question, note].some(value => card()!.outerHTML.includes(value)))
      throw Error("Private input leaked to the recommendation");
  }
  async function menu(selector: string) {
    click(".moreTools");
    await wait(selector, () => !!button(selector + ":enabled") && !document.querySelector(".changePanel"));
    click(selector);
  }
  async function measure(perform: () => Promise<void>) {
    let clicks = 0;
    const count = () => { clicks++; };
    document.addEventListener("click", count, true);
    try { await perform(); }
    finally { document.removeEventListener("click", count, true); }
    return clicks;
  }

  await wait("starting tickets", () => !!review(urgent) && !!review(other) && !!reply() && !!button(".returnHint"));
  enterText(input, question);
  enterText(reply()!, draft);
  await wait("pending draft", () => !!button(shortcut) && reply()?.value === draft && input.value === question);

  // Compare collecting the same three facts, keeping the priority answer last
  // so the next action starts at the same place on both routes.
  const collect = await measure(async () => {
    if (baseline) {
      click(".changesButton");
      await wait("unread rows", () => !!button(".changePanel .briefJump"));
      const links = Array.from(document.querySelectorAll<HTMLButtonElement>(".changePanel .briefJump"));
      if (links.map(b => b.dataset.target).join() !== [unread, edited].join())
        throw Error("Separate unread summary did not contain the two unread tickets in order");
      const panel = document.querySelector(".changePanel")!.getBoundingClientRect();
      if (panel.top < button(".moreTools")!.getBoundingClientRect().bottom)
        throw Error("Unread summary obscured the More menu");
      await menu(".askUnfinished");
      await wait("separate edit list", () => !!button('.unfinishedJump[data-edit-id="' + edited + '"]'));
      if (document.querySelectorAll(".unfinishedJump").length !== 1 || button(".unfinishedJump")!.dataset.kind !== "draft")
        throw Error("Unexpected interrupted ticket in separate list");
      await menu(".askFirstTask");
    } else {
      if (!button(".returnHint .askReturnPriority")?.innerText.includes("已讀案件排在最前"))
        throw Error("The unread-only hint hid the higher-priority read case");
      click(".returnHint .askReturnPriority");
    }
    await wait("read urgent ticket first", () => first() === urgent);
    if (!baseline) {
      checkCard([urgent, unread, edited]);
      if (document.querySelector(".returnHint") || !button(link(unread))?.innerText.includes("新派單") ||
          !button(link(edited))?.innerText.includes("草稿已改寫"))
        throw Error("The visible return summary did not explain both pending cases");
    }
  });
  if (JSON.stringify((await read()).cases) !== JSON.stringify(initial.cases) || input.value !== question)
    throw Error("Reading the three facts changed a ticket or cleared the composer");

  const handle = await measure(async () => {
    click(".firstTaskJump");
    await wait("open first review", () => document.activeElement === review(urgent));
    enterText(review(urgent)!, note);
    const approve = item(urgent) + ".reviewPanel > button:enabled";
    await wait("approve", () => !!button(approve));
    if (!baseline && (button(link(urgent))?.dataset.editKind !== "review" ||
        document.querySelectorAll(link(urgent)).length !== 1 || card()!.outerHTML.includes(note)))
      throw Error("Editing the priority created a duplicate row or revealed the note");
    click(approve);
    const record = item(urgent) + ".recordReply:enabled";
    await wait("prepared reply", () => !!button(record) && first() === urgent);
    click(record);
    await wait("follow-up recorded", () => !!button(item(urgent) + ".extendReply") && first() === unread);
    if (!baseline) checkCard([unread, edited]);
  });
  // Both routes already have a one-click shortcut back to the original edit.
  const resume = await measure(async () => {
    click(shortcut);
    await wait("resume draft", () => document.activeElement === reply() && reply()?.value === draft);
  });
  const steps = [collect, handle, resume];
  if (!baseline) {
    // Independently measure the menu fallback, then check row navigation
    // and live updates outside the measured workflow.
    const prior = card()!;
    steps.push(await measure(async () => {
      await menu(".askFirstTask");
      await wait("refresh recommendation", () => !prior.isConnected && !!button(".askFirstAgain") && first() === unread);
    }));
    checkCard([unread, edited]);
    click(link(edited));
    await wait("secondary draft", () => document.activeElement === reply() && !!button(item(edited) + ".backToFirstTask"));
    click(item(edited) + ".backToFirstTask");
    await wait("return to original row", () => document.activeElement === button(link(edited)));
    // Moving directly between two unread tickets must pin the next ticket's
    // update, even though the source card and return action stay the same.
    click(link(edited));
    await wait("unread draft", () => !!button(item(edited) + '.ackPriority[data-case="' + edited + '"]'));
    const oldRead = button(".ackPriority")!;
    click(item(edited) + '.nextFirstTask[data-next-id="' + unread + '"]');
    await wait("next unread review", () => document.activeElement === review(unread) &&
      !!button(item(unread) + '.ackPriority[data-case="' + unread + '"]'));
    if (oldRead.isConnected || document.querySelectorAll(".priorityUpdate").length !== 1 ||
        document.querySelector(".refreshPriority") || !document.querySelector(".priorityDetails")?.textContent?.includes(unread))
      throw Error("Continuing to the next task reused an unrelated acknowledgement");
    click(item(unread) + ".backToFirstTask");
    await wait("return to next recommendation", () => document.activeElement === button(link(unread)));
    checkCard([unread, edited]);
    enterText(reply()!, initial.cases[edited].review!.draft);
    await wait("remove only edit badge", () => !button(shortcut));
    checkCard([unread, edited], false);
    enterText(reply()!, draft);
    enterText(review(other)!, "只保留在視窗的筆記");
    await wait("additional read edit", () => !!button(link(other)) && !!button(shortcut));
    checkCard([unread, edited, other]);
    if (card()!.outerHTML.includes("只保留在視窗的筆記")) throw Error("Review text leaked into the card");
    click(link(other));
    await wait("read edit", () => document.activeElement === review(other));
    enterText(review(other)!, "");
    await wait("removed edit", () => !button(link(other)));
    click(item(other) + ".backToFirstTask");
    await wait("return to card after removal", () => document.activeElement === card());
    checkCard([unread, edited]);
  }
  if (!input.isConnected || input.value !== question || reply()?.value !== draft)
    throw Error("Lost the unsent question or the interrupted reply");
  return steps;
}
