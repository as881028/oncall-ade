import type { Board } from "./main";

export async function testCaseStatus(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const ticket = "CASE-101", reassigned = "CASE-102", legacy = "CASE-103";
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const current = (id: string) => '.msg[data-current][data-case="' + id + '"] ';
  const jump = (id: string) => button('.caseStatus[data-case="' + id + '"] .caseStatusJump[data-status-id="' + id + '"]');
  const kind = (id: string) => jump(id)?.dataset.targetKind;
  const log = () => document.querySelector(".messages")!.textContent!;
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => button('.composer button[aria-label="送出追問"]');
  const ask = async (text: string) => {
    enterText(input, text);
    await wait(() => input.value === text && !send().disabled);
    send().click();
    await wait(() => !input.value);
  };
  const visit = async (id: string, selector: string) => {
    jump(id).click();
    await wait(() => !!document.activeElement?.matches(current(id) + selector));
  };
  const back = async (id: string) => {
    button(current(id) + ".backToCaseStatus").click();
    await wait(() => !!jump(id) && document.activeElement === jump(id));
  };
  const unchanged = async (before: Board) => {
    const after = await read();
    if (JSON.stringify(after.cases) !== JSON.stringify(before.cases) || after.model.generation ||
        after.model.question || after.model.queued.length || after.pending.length)
      throw Error("A status query or jump changed a case or dispatched a job");
  };

  await wait(() => kind(legacy) === "start");
  if (log().includes("OLD-901") || !log().includes("CASE-103 已排入重新查證") || !log().includes("CASE-103 已取消"))
    throw Error("A legacy claim survived or an action receipt changed");
  if (initial.cases[reassigned].assignee !== "demo") {
    await wait(() => kind(ticket) === "follow_up");
    if (log().includes(reassigned) || document.querySelectorAll(".caseStatus").length !== 2 || input.value)
      throw Error("A reassigned case, duplicate card or unsent draft survived restart");
    await visit(ticket, ".replyWait input");
    await back(ticket);
    button('button[aria-label="清除追問脈絡"]').click();
    await wait(() => !document.querySelector(".caseStatus"));
    if (log().includes("OLD-901") || log().includes(reassigned)) throw Error("Reset exposed a stale case reference");
    await unchanged(initial);
    return;
  }

  await ask("查狀態 CASE-101");
  await wait(() => kind(ticket) === "review");
  await visit(ticket, ".reviewPanel textarea");
  await back(ticket);
  await unchanged(initial);
  await visit(ticket, ".reviewPanel textarea");
  enterText(document.activeElement as HTMLTextAreaElement, "使用者確認可完成建置");
  const panel = current(ticket) + ".reviewPanel ";
  await wait(() => !!button(panel + "> button:enabled"));
  button(panel + "> button").click();
  await wait(() => kind(ticket) === "draft");
  await back(ticket);
  const approved = await read();
  if (approved.agent.messages.length !== 4) throw Error("Approval added a new answer to the conversation");

  button(current(ticket) + ".askCase").click();
  const selected = () => !!document.querySelector('.routing[data-scope="' + ticket + '"]');
  await wait(selected);
  const draft = "查狀態未送出的追問";
  enterText(input, draft);
  await wait(() => input.value === draft && !send().disabled);
  button(current(reassigned) + '.contextActions .checkStatus[data-case="' + reassigned + '"]').click();
  await wait(() => kind(reassigned) === "start");
  await visit(reassigned, ".recheckCase");
  await back(reassigned);
  if (!selected() || input.value !== draft) throw Error("Button lookup replaced another ticket's draft");
  const old = jump(ticket);
  await ask("查狀態");
  await wait(() => !old.isConnected && kind(ticket) === "draft");
  if (document.querySelectorAll(".caseStatus").length !== 3)
    throw Error("Repeated lookup did not replace only the selected ticket's card");
  await unchanged(approved);

  await visit(ticket, ".proposal textarea");
  const minutes = document.querySelector<HTMLInputElement>(panel + ".followupControls input")!;
  enterText(minutes, "15");
  await wait(() => minutes.value === "15" && !!button(panel + ".recordReply:enabled"));
  button(panel + ".recordReply").click();
  await wait(() => kind(ticket) === "follow_up");
  await back(ticket);
  await visit(ticket, ".replyWait input");
  await back(ticket);
}
