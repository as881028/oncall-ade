import type { Board } from "./main";

export async function testResumeReply(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const direct = initial.config.scenario === "resume-reply";
  const wait = async (step: string, check: () => boolean) => {
    try {
      await until(check);
    } catch {
      throw Error("Resume reply timeout at " + step);
    }
  };
  const original = "RPL-102", sibling = "RPL-101", review = "RPL-100";
  const ticket = (id: string) => '.recoveryTicket[data-ticket="' + id + '"]';
  const field = (id: string) => document.querySelector<HTMLTextAreaElement>(ticket(id) + " .proposal textarea");
  const minutes = (id: string) => document.querySelector<HTMLInputElement>(ticket(id) + " .followupControls input")!;
  const task = (id: string) => '.taskRow[data-task="' + id + '"] .jumpTask';
  const question = document.querySelector<HTMLInputElement>(".composer input")!;
  const note = () => document.querySelector<HTMLTextAreaElement>(
    '.msg[data-case="' + review + '"][data-current] .reviewPanel label textarea');
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const click = (selector: string) => {
    const target = button(selector);
    if (!target || target.disabled || !target.getClientRects().length) throw Error("Missing " + selector);
    target.click();
  };
  const pending = "保留的覆核筆記", draft = "一般追問未送出";
  const first = "未送出的改寫內容甲", other = "未送出的改寫內容乙";
  const source = (id: string) => initial.cases[id].review!.draft;
  const bar = '.toggleTasks[aria-expanded="false"]';
  const throughBar = async (id: string) => {
    click(bar);
    await wait("expand " + id, () => !!button(task(id)));
    click(task(id));
    await wait("open " + id, () => !!field(id) && document.activeElement === field(id) && !!button(bar));
  };
  const shortcuts = async (...ids: string[]) => {
    if (!direct) return;
    const controls = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".resumeReply"));
    const expected = ids.sort().join();
    await wait("edited replies " + expected, () => controls().map(b => b.dataset.replyId).sort().join() === expected);
    for (const link of controls()) {
      if (!link.innerText.includes(link.dataset.replyId!) || /改寫內容|覆核筆記|一般追問/.test(link.outerHTML))
        throw Error("Reply shortcut missing ticket number or revealing private text");
    }
  };
  const edit = async (id: string, value: string, ...ids: string[]) => {
    enterText(field(id)!, value);
    await wait("edit " + id, () => field(id)?.value === value);
    await shortcuts(...ids);
    if (field(id)?.value !== value) throw Error("Reply edit was overwritten");
  };
  await wait("initial review and draft", () => !!note() && !!field(sibling));
  await shortcuts();
  if (initial.cases[original].contact?.next) {
    if (field(original) || field(sibling)?.value !== source(sibling) || question.value || note()?.value ||
        button(".resumeReview, .resumeReply") || !button(ticket(original) + " .extendReply"))
      throw Error("Restart restored private text or lost the follow-up");
    return 0;
  }

  enterText(question, draft);
  click(task(review));
  await wait("pending review", () => document.activeElement === note());
  enterText(note()!, pending);
  const pendingLink = '.resumeReview[data-review-id="' + review + '"]';
  await wait("review shortcut", () => !!button(pendingLink));
  await throughBar(original);
  enterText(minutes(original), "25");
  await wait("follow-up duration", () => minutes(original).value === "25");
  await shortcuts();
  await edit(original, first, original);
  await throughBar(sibling);
  await edit(sibling, other, original, sibling);
  await edit(sibling, source(sibling), original);
  await edit(sibling, "   ", original);
  await edit(sibling, "", original);
  await edit(sibling, other, original, sibling);
  if (document.querySelectorAll(".resumeReview").length !== 1 || !button(pendingLink))
    throw Error("Edited replies displaced the pending review");

  const section = field(original)!.closest("details")!;
  const expandedHeight = section.offsetHeight;
  section.open = false;
  const before = await read();
  // WebKit can retain a layout rect for a textarea inside closed details.
  // Measure the disclosure itself before counting the navigation clicks.
  if (document.activeElement !== field(sibling) || !button(bar) || button(task(original)) ||
      section.open || section.offsetHeight >= expandedHeight)
    throw Error("Before resume, sibling focused=" + (document.activeElement === field(sibling)) +
      ", task bar collapsed=" + !!button(bar) + ", original task visible=" + !!button(task(original)) +
      ", open=" + section.open + ", heights=" + expandedHeight + "/" + section.offsetHeight);
  let clicks = 0;
  const count = () => { clicks++; };
  document.addEventListener("click", count, true);
  try {
    if (direct) click('.resumeReply[data-reply-id="' + original + '"]');
    else await throughBar(original);
    await wait("original draft focus", () => section.open && section.offsetHeight >= expandedHeight &&
      document.activeElement === field(original) && !!field(original)?.getClientRects().length);
  } finally {
    document.removeEventListener("click", count, true);
  }
  if (JSON.stringify((await read()).cases) !== JSON.stringify(before.cases) ||
      field(original)?.value !== first || minutes(original).value !== "25" ||
      field(sibling)?.value !== other || minutes(sibling).value !== "60" ||
      question.value !== draft || note()?.value !== pending)
    throw Error("Resuming a reply changed a ticket, lost an edit or crossed follow-up settings");

  click(ticket(original) + " .recordReply");
  await wait("registered reply", () => !!button(ticket(original) + " .extendReply"));
  await shortcuts(sibling);
  if (field(original) || button(ticket(original) + " .recordReply") || !button(pendingLink))
    throw Error("Recording a reply left a duplicate action or removed the pending review");
  if (direct) {
    click('.resumeReply[data-reply-id="' + sibling + '"]');
    await wait("sibling shortcut", () => document.activeElement === field(sibling));
    click(pendingLink);
    await wait("resume pending review", () => document.activeElement === note());
  }
  if (field(sibling)?.value !== other || note()?.value !== pending || question.value !== draft)
    throw Error("Recording a reply lost an unrelated edit");
  return clicks;
}
