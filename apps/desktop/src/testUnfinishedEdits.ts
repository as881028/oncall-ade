import type {Board} from "./main";

export async function testUnfinishedEdits(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const review = "EDT-100", draft = "EDT-101", check = "EDT-102";
  const question = document.querySelector<HTMLInputElement>(".composer input")!;
  const unsent = "保留提問內容", noteText = "保留覆核內容", newDraft = "改寫甲的內容", newCheck = "改寫乙的內容";
  const message = (n: number) => '.msg[data-line="agent-' + n + '"]';
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const ticket = (id: string) => '.recoveryTicket[data-ticket="' + id + '"]';
  const note = () => document.querySelector<HTMLTextAreaElement>(
    '.msg[data-current][data-case="' + review + '"] .reviewPanel label textarea')!;
  const reply = (id: string) => document.querySelector<HTMLTextAreaElement>(ticket(id) + " .proposal textarea");
  const minutes = () => document.querySelector<HTMLInputElement>(ticket(check) + " .followupControls input")!;
  const card = () => document.querySelector<HTMLElement>(".unfinishedEdits")!;
  const wait = async (step: string, condition: () => boolean) => {
    try { await until(condition); }
    catch { throw Error("Unfinished edits timeout at " + step); }
  };
  const submit = async (n: number, text: string) => {
    enterText(question, text);
    const send = () => button('.composer button[aria-label="送出追問"]:enabled');
    await wait("submit " + n, () => question.value === text && !!send());
    send()!.click();
    await wait("answer " + n, () => !question.value && !!document.querySelector(message(n)));
  };
  const latest = async (n: number) => {
    await wait("latest " + n, () => !!document.querySelector(message(n) + " .unfinishedEdits"));
    if (document.querySelectorAll(".unfinishedEdits").length !== 1 || card().tabIndex !== -1)
      throw Error("Expected one live unfinished edits card");
  };
  const rows = async (...ids: string[]) => {
    const links = () => Array.from(card().querySelectorAll<HTMLButtonElement>(".unfinishedJump"));
    const expected = ids.sort().join();
    await wait("entries " + expected, () => links().map(b => b.dataset.editId).sort().join() === expected &&
      !!card().querySelector(".unfinishedEmpty") === !ids.length);
    for (const link of links()) {
      const id = link.dataset.editId!;
      const kind = id === review ? "review" : id === check ? "check" : "draft";
      if (link.dataset.kind !== kind || !link.innerText.includes(id) || !link.getClientRects().length)
        throw Error("Incorrect unfinished edit target " + id);
    }
    if ([unsent, noteText, newDraft, newCheck].some(text => card().outerHTML.includes(text)))
      throw Error("Private content appeared in the unfinished edits answer");
  };
  const visit = async (id: string, target: HTMLElement) => {
    const link = button('.unfinishedJump[data-edit-id="' + id + '"]')!;
    link.click();
    await wait("open " + id, () => document.activeElement === target);
    const owner = target.closest(".recoveryTicket, .msg")!;
    if (!owner.querySelector(".backToEdits") || document.querySelectorAll(".backToEdits").length !== 1 ||
        (id !== review && !target.closest("details")?.open))
      throw Error("Incorrect return location for " + id);
    return link;
  };
  const back = async (target: HTMLElement) => {
    button(".backToEdits")!.click();
    await wait("return from editor", () => document.activeElement === target);
    if (!question.isConnected || question.value !== unsent) throw Error("Lost the unsent question");
  };

  await wait("editors", () => !!note() && !!reply(draft));
  if (initial.agent.messages.length) {
    await latest(5);
    await rows();
    if (note().value || question.value || reply(draft)?.value !== initial.cases[draft].review!.draft ||
        reply(check) || !button(ticket(check) + " .extendReply") || button(".resumeReview, .resumeReply"))
      throw Error("Restart restored private content or lost a registered reply");
    return;
  }

  await submit(1, "工作總覽");
  await submit(2, "我剛才有哪些單寫到一半？");
  await latest(2);
  await rows();
  enterText(note(), "  ");
  enterText(reply(draft)!, "");
  await rows();
  enterText(note(), noteText);
  enterText(reply(draft)!, newDraft);
  enterText(reply(check)!, newCheck);
  await rows(review, draft, check);
  // The untouched fourth ticket appears only on the numbered overview.
  await submit(3, "查狀態 第 4 張");
  if (!document.querySelector(message(3) + ' .caseStatus[data-case="EDT-103"]'))
    throw Error("Unfinished edits displaced the original numbered overview");

  enterText(question, unsent);
  await wait("unsent question", () => question.value === unsent);
  button(".moreTools")!.click();
  await wait("menu", () => !!button(".askUnfinished:enabled"));
  button(".askUnfinished")!.click();
  await latest(4);
  await wait("earlier card", () => !!button(message(2) + " .askEditsAgain:enabled"));
  button(message(2) + " .askEditsAgain")!.click();
  await latest(5);
  await rows(review, draft, check);
  for (const n of [2, 4]) {
    if (!button(message(n) + " .askEditsAgain") || button(message(n) + " .unfinishedJump"))
      throw Error("A superseded card still offers old edits");
  }
  await back(await visit(review, note()));
  reply(draft)!.closest("details")!.open = false;
  await back(await visit(draft, reply(draft)!));
  if (JSON.stringify((await read()).cases) !== JSON.stringify(initial.cases) ||
      note().value !== noteText || reply(draft)?.value !== newDraft || reply(check)?.value !== newCheck)
    throw Error("Viewing unfinished edits changed cases or crossed ticket drafts");

  await visit(draft, reply(draft)!);
  enterText(reply(draft)!, initial.cases[draft].review!.draft);
  await rows(review, check);
  await back(card());
  enterText(reply(draft)!, newDraft);
  await rows(review, draft, check);
  reply(check)!.closest("details")!.open = false;
  await visit(check, minutes());
  enterText(minutes(), "25");
  await wait("confirm follow-up", () => minutes().value === "25" && !!button(ticket(check) + " .recordReply:enabled"));
  button(ticket(check) + " .recordReply")!.click();
  await wait("registration", () => !!button(ticket(check) + " .extendReply"));
  await rows(review, draft);
  await back(card());
  if (note().value !== noteText || reply(draft)?.value !== newDraft || reply(check))
    throw Error("Registering a reply removed another edit or offered a duplicate reply");
}
