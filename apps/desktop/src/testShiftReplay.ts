import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";
import {pickInvestigated} from "./testShiftHome";

// Isolated native OpenCode fixture only. The source clock advances when the
// WebView confirms the preceding state. The real polling workers keep running.
export async function testShiftReplay(
  wait: (test: () => boolean) => Promise<void>,
  observe: (label: string, check: (b: Board) => boolean) => Promise<Board>,
  enter: (input: HTMLInputElement, value: string) => void,
) {
  const first = "OPS-401", second = "OPS-402", alarm = "KUMA-1";
  const draft = "請核對最新資料，說明影響範圍與下一步";
  const otherDraft = "請核對訂單延遲的時段";
  const card = (id: string) => '.msg[data-current][data-case="' + id + '"]';
  const input = () => document.querySelector<HTMLInputElement>(".composer input")!;
  const scoped = (id: string) => !!document.querySelector('.routing[data-scope="' + id + '"]');
  const resume = (id: string) => document.querySelector<HTMLButtonElement>('.resumeDrafts [data-resume="' + id + '"]');
  const done = (b: Board, id: string) => b.cases[id]?.sessions.standard?.state === "done";
  const advance = (step: number) => window.__TAURI__.core.invoke("rendered", {step});
  function page(name: string) {
    const control = Array.from(document.querySelectorAll<HTMLButtonElement>(".sidebar > button"))
      .find(el => el.innerText.startsWith(name));
    if (!control || control.disabled) throw Error("Missing page " + name);
    control.click();
  }
  const initial = await observe("First Ticket and healthy sample", b => b.sample > 0 && done(b, first));
  const original = initial.cases[first].sessions.standard.turns[0];
  if (!initial.config.auto || !original.automatic || Object.keys(initial.cases).length !== 1)
    throw Error("Expected exactly one automatic investigation before leaving");
  const mine = () => document.querySelector<HTMLButtonElement>('[data-shift-group="mine"]')!;
  mine().click();
  const details = await pickInvestigated(first, wait);
  details.click();
  await wait(() => !!document.querySelector(card(first) + " .askCase:enabled")?.getClientRects().length);
  const follow = document.querySelector<HTMLButtonElement>(card(first) + " .askCase")!;
  if (follow.textContent !== "追問 ADE") throw Error("No direct follow-up on the original reply");
  follow.click();
  await wait(() => scoped(first) && document.activeElement === input());
  const sideBySide = document.querySelector(".chatColumns")!.clientWidth > 820;
  if (sideBySide !== !!document.querySelector(".shiftPane"))
    throw Error("Follow-up obscured the composer or discarded the side-by-side answer");
  enter(input(), draft);
  await wait(() => input().value === draft);
  page("設定");
  await wait(() => !!document.querySelector(".advancedUI") && !input().getClientRects().length);

  if (!document.querySelector(".ratingNotice")?.textContent?.includes("第一代系統為準"))
    throw Error("Missing company evaluation status");

  // No operator input between leaving and returning. A new assignment and
  // three or more down polls concern two distinct investigations.
  await advance(91);
  let active = await observe("New Ticket and automatic alarm", b => done(b, second) && done(b, alarm));
  for (let i = 0; i < 2; i++) {
    const previous = active.sample;
    active = await observe("Repeated alarm reading", b => b.sample > previous);
  }
  await advance(92);
  const update = await observe("First Ticket supplement", b => !!b.cases[first]?.changed &&
    b.cases[first].updated === initial.cases[first].updated + 600);
  const returned = await observe("Repeated assignment and alarm", b =>
    b.sample > update.sample && b.jira_at > update.jira_at && !b.model.question);
  if (Object.keys(returned.cases).length !== 3 || returned.model.queued.length ||
      [first, second, alarm].some(id => returned.cases[id]?.sessions.standard?.turns.length !== 1) ||
      !returned.cases[second].sessions.standard.turns[0].automatic)
    throw Error("Lost or duplicate work during the simulated interruption");

  page("值班對話");
  await wait(() => !!input().getClientRects().length && scoped(first) && input().value === draft);
  await wait(() => !!document.querySelector(card(second) + " .shiftEntry")?.getClientRects().length &&
    document.querySelector(card(second) + " .shiftEntry")?.textContent === "查看詳情");
  if (!document.querySelector(card(second) + " .shiftSentence")?.textContent?.includes("已初步調查完畢，請確認服務狀態。"))
    throw Error("New assignment was not presented as a completed investigation");
  await revealShiftHistory(wait);
  const originalRow = '.msg[data-line="agent-' + original.chat_message + '"]';
  await wait(() => !!document.querySelector(originalRow)?.textContent?.includes(original.answer) &&
    [first, second, alarm].every(id => document.querySelectorAll(card(id)).length === 1));

  if (document.querySelector("[data-jira]")) throw Error("Unconfigured Jira destination was offered");
  const note = "其他人新增公開留言";
  document.querySelector<HTMLButtonElement>(card(second) + " .shiftEntry")!.click();
  await wait(() => !!document.querySelector(".shiftPane " + card(second)));
  if (!scoped(first) || input().value !== draft || resume(first))
    throw Error("Reading another initial result moved the draft or switched the reply target");
  if (!original.answer.includes("Modify，尚需確認影響時段") ||
      !document.querySelector(card(second))?.textContent?.includes("Adopt，延遲數據與初判相符"))
    throw Error("Missing the original evaluation or the second Ticket's independent reason");
  const expectedAt = update.cases[first].updated - 60;
  if (update.cases[first].contact || update.cases[first].reply_comment || update.cases[first].comment_epoch ||
      update.cases[first].assignment_comment?.at !== expectedAt ||
      !document.querySelector(card(first) + ' [data-comment-at="' + expectedAt + '"]')?.textContent?.includes(note) ||
      !document.querySelector(originalRow + ' [data-kind="updated"][data-later="' + first + '"]') ||
      document.querySelector(card(second) + " [data-comment-at]"))
    throw Error("The new public comment was lost, attributed to another case, or treated as a reply receipt");

  // Discard the pre-existing draft, then ask an ambiguous follow-up. A
  // status inquiry lets the same host verify the chosen target without
  // changing the four investigations used for comparison with the CLI.
  const submit = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled');
  const target = (id:string) => document.querySelector<HTMLButtonElement>('.replyTargets [data-target="' + id + '"]');
  enter(input(), "");
  await wait(() => input().value === "");
  enter(input(), "那現在怎麼處理？");
  await wait(() => !!submit());
  submit()!.click();
  await wait(() => !!target(first) && !!target(second) && !!target(alarm));
  if (input().value !== "那現在怎麼處理？" || !scoped(first) || submit())
    throw Error("An unclear question was sent or discarded during clarification");
  enter(input(), "查狀態");
  await wait(() => !target(first) && !!submit());
  submit()!.click();
  await wait(() => !!target(second));
  target(second)!.click();
  await wait(() => scoped(second) && input().value === "" && !target(second));
  const confirm = await observe("Single scoped status", b => b.agent.messages.some(m => m.question === "查狀態"));
  const answers = confirm.agent.messages.filter(m => m.question === "查狀態");
  if (answers.length !== 1 || !answers[0].case_status || answers[0].topics.join() !== second ||
      confirm.model.question || confirm.agent.messages.some(m => m.question?.includes("那現在怎麼處理")))
    throw Error("Clarification did not send only the selected question once");
  document.querySelector<HTMLButtonElement>(card(first) + " .askCase")!.click();
  await wait(() => scoped(first));
  enter(input(), draft);
  await wait(() => input().value === draft);

  // A second healthy reading must not reopen the alert or repeat its notification.
  await advance(93);
  const recovery = await observe("Kuma recovery", b => b.cases[alarm]?.closed);
  const stable = await observe("Repeated healthy reading", b =>
    b.sample > recovery.sample && b.jira_at > recovery.jira_at);
  if (!stable.cases[alarm].closed || !stable.cases[alarm].update?.events.includes("Recovered") ||
      stable.notices.filter(n => n === alarm + " 已恢復").length !== 1)
    throw Error("Missing or repeated recovery notice");
  const closed = '.msg[data-line="' + alarm + '-closed"]';
  await wait(() => document.querySelectorAll(closed).length === 1 &&
    !!document.querySelector(closed)?.textContent?.includes("已回報正常"));
  const changes = document.querySelector<HTMLButtonElement>(".workStrip .changesButton")!;
  changes.click();
  await wait(() => !!document.querySelector('.briefJump[data-target="' + alarm + '"] .briefEvents')
    ?.textContent?.includes("告警解除"));
  if (!document.querySelector('.briefJump[data-target="' + first + '"]')?.textContent?.includes(note))
    throw Error("Missing the public comment in the unread list");
  changes.click();

  // Take the same path as the operator, including the link into the second Ticket.
  const overview = '.workOverview[data-query="open"]';
  const pick = (id:string) => document.querySelector<HTMLButtonElement>('.shiftPicker [data-shift-id="' + id + '"]');
  mine().click();
  await wait(() => !!pick(first)?.getClientRects().length && !!pick(second)?.getClientRects().length);
  if (!pick(first)?.textContent?.includes(update.cases[first].title) || pick(alarm) || !scoped(first) ||
      input().value !== draft || !document.querySelector(card(first))?.textContent?.includes(note))
    throw Error("Opening the picker lost the scoped draft, supplement, or recovery");
  mine().click();
  await wait(() => !pick(first)?.getClientRects().length);
  document.querySelector<HTMLButtonElement>(".composer .leaveCase")!.click();
  await wait(() => !scoped(first) && !input().value && !!resume(first));
  enter(input(), "工作總覽");
  await wait(() => input().value === "工作總覽");
  document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled')!.click();
  await wait(() => !!document.querySelector(overview) && !!resume(first));
  resume(first)!.click();
  await wait(() => scoped(first) && input().value === draft);
  const list = document.querySelector(overview)!;
  const links = Array.from(list.querySelectorAll<HTMLButtonElement>("[data-topic]"));
  if (list.querySelector(".overviewNow b")?.textContent !== "目前共 2 件" ||
      links.length !== 2 || ![first, second].every(id => links.some(link => link.dataset.topic === id)) ||
      !links.find(link => link.dataset.topic === first)?.textContent?.includes(note) ||
      !scoped(first) || input().value !== draft)
    throw Error("Work overview lost the draft or listed the wrong open Tickets");
  links.find(link => link.dataset.topic === second)!.click();
  await wait(() => !!document.querySelector(card(second) + " .overviewActions"));
  document.querySelector<HTMLButtonElement>(card(second) + " .askCase")!.click();
  await wait(() => scoped(second) && input().value === "" && !!resume(first));
  enter(input(), otherDraft);
  await wait(() => input().value === otherDraft);
  resume(first)!.click();
  await wait(() => scoped(first) && input().value === draft && !!resume(second));
  await wait(() => !!submit());
  submit()!.click();
  const result = await observe("Follow-up on the original Ticket", b => done(b, first) &&
    b.cases[first].sessions.standard.turns.length === 2 && !b.model.question);
  const [prior, answer] = result.cases[first].sessions.standard.turns;
  if (prior.answer !== original.answer || answer.automatic || !answer.question.includes(draft) ||
      !answer.answer.includes("補件指出付款頁受影響") || !answer.answer.includes("Reject，付款頁仍受影響，暫緩結案") ||
      result.cases[first].changed || result.cases[first].assignment_comment)
    throw Error("The resumed investigation lost the original answer or the supplement");
  await wait(() => !!document.querySelector(card(first))?.textContent?.includes(answer.answer) && !!resume(second));
  if (JSON.stringify(result.cases).includes(otherDraft) || JSON.stringify(result.agent.messages).includes(otherDraft))
    throw Error("The second Ticket's unsent draft leaked into saved work");
  resume(second)!.click();
  await wait(() => scoped(second) && input().value === otherDraft && !resume(first));
}
