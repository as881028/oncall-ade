import type { Board } from "./main";

export async function testReturnStatus(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => button('.composer button[aria-label="送出追問"]');
  const current = (id: string) => '.msg[data-current][data-case="' + id + '"] ';
  const card = (id: string) => '.returnStatus[data-case="' + id + '"]';
  const state = (id: string) => document.querySelector<HTMLElement>(card(id))?.dataset.state;
  const jump = (id: string) => button(card(id) + " .returnStatusJump");
  const back = async (id: string) => {
    button(current(id) + ".backToReturnStatus").click();
    await wait(() => !!jump(id) && document.activeElement === jump(id));
  };
  const visit = async (id: string, selector: string) => {
    jump(id).click();
    await wait(() => !!document.activeElement?.matches(current(id) + selector));
  };
  const ask = async (text: string) => {
    enterText(input, text);
    await wait(() => input.value === text && !send().disabled);
    send().click();
    await wait(() => !input.value);
  };
  const verifyCases = async (before: Board) => {
    const after = await read();
    if (JSON.stringify(after.cases) !== JSON.stringify(before.cases) || after.model.generation ||
        after.model.question || after.model.queued.length || after.pending.length)
      throw Error("A status lookup or jump changed a case or started an investigation");
  };
  const ticket = "RTN-105", comment = "RTN-102", pending = "RTN-109";
  if (initial.agent.messages.length) {
    await wait(() => state(ticket) === "waiting" && state(pending) === "start");
    if (state(comment) || document.querySelector(".messages")?.textContent?.includes(comment) ||
        document.querySelectorAll(".returnStatus").length !== 2)
      throw Error("Reassigned ticket or duplicate live status visible after restart");
    await visit(ticket, ".replyWait input");
    await back(ticket);
    button('button[aria-label="清除追問脈絡"]').click();
    await wait(() => !document.querySelector(".returnStatus"));
    await verifyCases(initial);
    return;
  }

  await ask(ticket + " 可以轉回嗎？");
  await wait(() => state(ticket) === "review");
  await visit(ticket, ".reviewPanel textarea");
  await back(ticket);
  await verifyCases(initial);

  // The same answer follows explicit operator actions without a new question.
  await visit(ticket, ".reviewPanel textarea");
  enterText(document.activeElement as HTMLTextAreaElement, "使用者確認可完成建置");
  const panel = current(ticket) + ".reviewPanel ";
  await wait(() => !!button(panel + "> button:enabled"));
  button(panel + "> button").click();
  await wait(() => state(ticket) === "ready");
  await back(ticket);
  await visit(ticket, ".proposal textarea");
  if (!(document.activeElement as HTMLTextAreaElement).value.includes("使用者確認可完成建置"))
    throw Error("Missing reviewed draft at status destination");
  const minutes = document.querySelector<HTMLInputElement>(panel + ".followupControls input")!;
  enterText(minutes, "15");
  await wait(() => minutes.value === "15" && !!button(panel + ".recordReply:enabled"));
  button(panel + ".recordReply").click();
  await wait(() => state(ticket) === "waiting");
  await back(ticket);
  await visit(ticket, ".replyWait input");
  await back(ticket);
  const recorded = await read();
  if (recorded.agent.messages.length !== 1) throw Error("Status updates created extra replies");

  // A button lookup is independent of a pending scoped question.
  button(current(pending) + ".askCase").click();
  const selected = () => !!document.querySelector('.routing[data-scope="' + pending + '"]');
  await wait(selected);
  const draft = "轉回狀態未送出問題";
  enterText(input, draft);
  await wait(() => input.value === draft && !send().disabled);
  button('.checkReturn[data-case="' + comment + '"]').click();
  await wait(() => state(comment) === "check");
  await visit(comment, ".followupControls input");
  await back(comment);
  if (!selected() || input.value !== draft) throw Error("Lookup replaced the scoped draft");
  await ask("這張單還缺哪一步才能轉回？");
  await wait(() => state(pending) === "start");
  await visit(pending, ".recheckCase");
  await back(pending);
  const earlier = jump(ticket);
  button('.checkReturn[data-case="' + ticket + '"]').click();
  await wait(() => state(ticket) === "waiting" && !earlier.isConnected);
  if (document.querySelectorAll(".returnStatus").length !== 3)
    throw Error("Repeating a lookup should replace only that ticket's card");
  await verifyCases(recorded);
}
