import type {Board} from "./main";

// Isolated native OpenCode fixture only. The source clock advances when the
// WebView confirms the preceding state. The real polling workers keep running.
export async function testShiftReplay(
  wait: (test: () => boolean) => Promise<void>,
  observe: (label: string, check: (b: Board) => boolean) => Promise<Board>,
  enter: (input: HTMLInputElement, value: string) => void,
) {
  const first = "OPS-401", second = "OPS-402", alarm = "KUMA-1";
  const draft = "請核對補件後的影響範圍與下一步";
  const card = (id: string) => '.msg[data-current][data-case="' + id + '"]';
  const input = () => document.querySelector<HTMLInputElement>(".composer input")!;
  const scoped = () => !!document.querySelector('.routing[data-scope="' + first + '"]');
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
  await wait(() => !!document.querySelector(card(first) + " .askCase:enabled"));
  document.querySelector<HTMLButtonElement>(card(first) + " .askCase")!.click();
  await wait(scoped);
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
  await wait(() => !!input().getClientRects().length && scoped() && input().value === draft);
  const originalRow = '.msg[data-line="agent-' + original.chat_message + '"]';
  await wait(() => !!document.querySelector(originalRow)?.textContent?.includes(original.answer) &&
    [first, second, alarm].every(id => document.querySelectorAll(card(id)).length === 1));
  const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]:enabled');
  await wait(() => !!send());
  send()!.click();
  const result = await observe("Follow-up on the original Ticket", b => done(b, first) &&
    b.cases[first].sessions.standard.turns.length === 2 && !b.model.question);
  const [prior, answer] = result.cases[first].sessions.standard.turns;
  if (prior.answer !== original.answer || answer.automatic || !answer.question.includes(draft) ||
      !answer.answer.includes("補件指出付款頁受影響") || result.cases[first].changed)
    throw Error("The resumed investigation lost the original answer or the supplement");
  await wait(() => !!document.querySelector(card(first))?.textContent?.includes(answer.answer));
}
