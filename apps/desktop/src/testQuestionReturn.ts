import type {Board} from "./main";

// The held platform worker denies OpenCode access in test mode. Its delayed
// failure must still be reachable as the reply to this particular question.
export async function testQuestionReturn(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
  done: (check: () => Promise<boolean>) => Promise<void>, rendered: (step: number) => Promise<void>,
  command: (value: string) => Promise<unknown>,
) {
  const question = "ASK-101 目前進度如何？", draft = "正在撰寫的下一筆指令";
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const pending = () => button(".chatTop .pendingQuestions");
  const result = () => button(".chatTop .questionResult");
  const row = (id: string) => document.querySelector<HTMLElement>(`.messages .msg[data-line="${id}"]`);
  const wait = async (step: string, check: () => boolean) => {
    try { await until(check); }
    catch { throw Error("Question return timeout at " + step); }
  };
  if (initial.config.scenario === "question-return-reopen") {
    const reply = initial.agent.messages.find(m => m.sent && m.question === question);
    if (!reply) throw Error("Missing saved delayed reply");
    await wait("reopened reply", () => !!row("agent-" + reply.number)?.querySelector(".originalQuestion"));
    if (pending() || result() || row("waiting") || input.value || initial.model.question ||
        initial.model.queued.length || initial.pending.length)
      throw Error("Restart reconstructed the temporary question shortcut or input draft");
    return;
  }

  const viaDetail = initial.config.scenario === "question-queue-detail";
  const interrupted = initial.config.scenario === "question-queue-away" || viaDetail;
  if (initial.config.scenario === "question-queue" || interrupted) {
    // In platform mode a second question can queue behind the same text.
    for (let count = 1; count <= 3; count++) {
      enterText(input,question);
      await wait("type " + count, () => input.value === question && !!button(".composer button.primary:enabled"));
      button(".composer button.primary")!.click();
      await wait("accepted " + count, () => !input.value && !!pending()?.textContent?.includes(count + " 件"));
    }
    const queued = await read();
    const ids = queued.model.question_links!;
    if (new Set([ids.active,...ids.queued]).size !== 3 || ids.queued.length !== 2)
      throw Error("Same-text questions were collapsed");
    pending()!.click();
    await wait("current question", () => document.activeElement === row("waiting"));
    const step = async (from:string, label:string, to:string) => {
      const link = Array.from(row(from)!.querySelectorAll<HTMLButtonElement>(".questionSteps button"))
        .find(el => el.textContent === label);
      if (!link) throw Error("Missing " + label + " at " + from);
      link.click();
      await wait("queue " + to, () => !!row(to) && document.activeElement === row(to));
    };
    await step("waiting","下一題","queued-0");
    await step("queued-0","下一題","queued-1");
    await step("queued-1","上一題","queued-0");
    if (interrupted) {
      button('.msg[data-current][data-case="ASK-102"] .byline button')!.click();
      await wait("switch to second case", () => !!document.querySelector(".detail .hero small")?.textContent?.includes("ASK-102"));
      button("nav.sidebar > button")!.click();
      await wait("back to queue", () => !!pending()?.getClientRects().length);
    }
    input.focus();
    enterText(input,draft);
    await wait("general draft", () => input.value === draft);
    await rendered(4);
    await wait("three answers", () => !pending() && !!result() && !!row("agent-3"));
    const replies = (await read()).model.question_links!.replies;
    if (replies.length !== 3 || !replies.some(([id,n]) => id === ids.queued[0] && n === 2) ||
        document.activeElement !== input || input.value !== draft || document.querySelector(".questionSteps"))
      throw Error("Queue progress changed the selected question or draft");
    if (interrupted && !result()!.textContent?.includes("2 件"))
      throw Error("Lost the automatic or explicitly selected result");
    const firstShortcut = result()!;
    if (viaDetail) {
      button('.msg[data-current][data-case="ASK-102"] .byline button')!.click();
      await wait("two ready in detail", () => !!button(".detailQuestionResult")?.textContent?.includes("2 件"));
      const link = button(".detailQuestionResult")!;
      link.focus();
      link.click();
    } else firstShortcut.click();
    await wait("selected second answer", () => !!result() === interrupted && document.activeElement === row("agent-2"));
    if (firstShortcut.isConnected) throw Error("The next result reused the previous button");
    if (input.value !== draft || !row("agent-2")!.textContent?.includes("來源摘要"))
      throw Error("The middle question did not receive its own platform reply");
    if (interrupted) {
      if (viaDetail) {
        button(".returnToDetail")!.click();
        await wait("remaining result in detail", () => !!button(".detailQuestionResult")?.getClientRects().length &&
          document.activeElement === button('.detail .tabs [aria-pressed="true"]'));
        const remaining = button(".detailQuestionResult")!;
        if (remaining.textContent !== "查看追問結果") throw Error("Consumed result remained in the count");
        remaining.click();
      } else result()!.click();
      await wait("automatic answer after selection", () => !result() && document.activeElement === row("agent-1"));
      if (input.value !== draft) throw Error("Automatic result displaced the general draft");
      if (viaDetail) {
        button(".returnToDetail")!.click();
        await wait("last return", () => !!document.querySelector(".detail")?.getClientRects().length);
        if (button(".detailQuestionResult") || button(".returnToDetail")) throw Error("A shortcut remained after both visits");
      }
    }
    return;
  }

  await wait("isolated chat", () => !!document.querySelector(".chatTop")?.textContent?.includes("主 Agent · OpenCode"));
  enterText(input, question);
  await wait("question", () => input.value === question && !!button(".composer button.primary:enabled"));
  button(".composer button.primary")!.click();
  await done(async () => (await read()).model.status === "OpenCode 調查中");
  await wait("progress", () => !input.value && !!pending() && !!row("waiting")?.querySelector(".checking"));
  enterText(input, draft);
  await wait("draft", () => input.value === draft && !!document.querySelector(".composer .localMode"));

  // Push both the question and progress outside the initial 40-line slice.
  for (let i = 0; i < 23; i++) await command("查狀態 ASK-102");
  const held = await read();
  const last = held.agent.messages.at(-1)!;
  await wait("long history", () => !!row("agent-" + last.number)?.querySelector(".caseStatus"));
  if (held.agent.messages.length !== 23 || !pending()?.getClientRects().length ||
      row("asking") || row("waiting") || result() || input.value !== draft)
    throw Error("Pending question was not beyond the visible message slice");
  pending()!.click();
  await wait("pending jump", () => !!row("waiting") && document.activeElement === row("waiting"));
  const asking = row("asking");
  if (asking?.querySelector("p")?.textContent !== question || !row("waiting")!.querySelector(".checking") ||
      !(asking.compareDocumentPosition(row("waiting")!) & Node.DOCUMENT_POSITION_FOLLOWING) ||
      input.value !== draft || result())
    throw Error("Progress jump missed the question or changed the draft");

  input.focus();
  input.setSelectionRange(2, 5);
  await rendered(4);
  await wait("delayed result", () => !pending() && !!result()?.getClientRects().length && !row("waiting"));
  const finished = await read();
  const reply = finished.agent.messages.at(-1)!;
  const checkDraft = () => {
    if (!input.isConnected || input.value !== draft || !document.querySelector(".composer .localMode"))
      throw Error("Question navigation replaced the unfinished local command");
  };
  checkDraft();
  if (document.activeElement !== input || input.selectionStart !== 2 || input.selectionEnd !== 5 ||
      reply.question !== question || !reply.sent || finished.model.question)
    throw Error("Reply stole selection or was not attached to the pending question");

  // Place a newer local receipt after the reply. Jumping to the tail is wrong.
  await command("查狀態 ASK-102");
  const before = await read();
  await wait("newer receipt", () => !!row("agent-" + before.agent.messages.at(-1)!.number)?.querySelector(".caseStatus"));
  if (!result() || document.activeElement !== input) throw Error("New receipt displaced the reply shortcut");
  result()!.click();
  const line = "agent-" + reply.number;
  await wait("reply jump", () => !result() && !!row(line) && document.activeElement === row(line));
  const link = row(line)!.querySelector<HTMLButtonElement>(".originalQuestion");
  if (!link?.textContent?.includes(question)) throw Error("Missing original question link at reply");
  link.click();
  await wait("original question", () => !!row(line + "-q") && document.activeElement === row(line + "-q"));
  const original = row(line + "-q")!;
  const back = original.querySelector<HTMLButtonElement>(".backToList");
  if (original.querySelector("p")?.textContent !== question || !back)
    throw Error("Reply returned to a different question");
  back.click();
  await wait("back to reply", () => document.activeElement === link);
  checkDraft();
  const after = await read();
  if (pending() || result() || JSON.stringify(before.agent) !== JSON.stringify(after.agent) ||
      JSON.stringify(before.cases) !== JSON.stringify(after.cases) || after.model.question ||
      after.model.queued.length || after.model.generation || after.pending.length)
    throw Error("Following the delayed reply changed history, read state or work");
}
