import type { Board } from "./main";

export async function testReturnList(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => button('.composer button[aria-label="送出追問"]');
  const toggle = () => button(".nextSummary .returnToggle");
  const panel = ".returnPanel", card = ".returnCard";
  const ready = () => button(panel + ' .returnJump[data-case="RTN-101"]');
  const check = () => button(card + ' .returnJump[data-case="RTN-102"]');
  const editor = (id: string, selector: string) => '.msg[data-current][data-case="' + id + '"] .reviewPanel ' + selector;
  const draft = "轉回清單未送出的問題";
  const entries = (scope: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(scope + " .returnJump"),
    row => row.dataset.case + "/" + row.dataset.kind).sort().join(",");
  const all = "RTN-101/ready,RTN-102/check,RTN-103/later";
  const remaining = "RTN-101/ready,RTN-103/later";
  const verifyCounts = (before: boolean) => {
    const text = toggle().textContent ?? "";
    if (!/可轉回\s*1\s*件/.test(text) || (before ? !/確認是否已回覆\s*1\s*件/.test(text) : text.includes("確認是否已回覆")))
      throw Error("Unexpected return counts " + text);
  };
  const unchanged = async () => {
    const board = await read();
    if (input.value !== draft || JSON.stringify(board.cases) !== JSON.stringify(initial.cases) ||
        board.model.generation || board.model.question || board.model.queued.length || board.pending.length)
      throw Error("Visiting a return entry changed cases, dispatch state or unsent text");
  };
  await wait(() => !!toggle());
  if (initial.agent.messages.length) {
    // Rebuild the card from the current board, without submitting the question again.
    await wait(() => entries(card) === remaining);
    toggle().click();
    await wait(() => entries(panel) === remaining);
    verifyCounts(false);
    if (input.value || initial.cases["RTN-102"].prompt?.kind !== "follow_up")
      throw Error("Unexpected draft or missing follow-up after restart");
    ready().focus();
    ready().dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
    await wait(() => !document.querySelector(panel) && document.activeElement === toggle());
    // Repeating the command from the toolbar must not duplicate live suggestions.
    button(".moreTools").click();
    await wait(() => !!document.querySelector(".workCommands"));
    Array.from(document.querySelectorAll<HTMLButtonElement>(".workCommands button"))
      .find(el => el.textContent === "轉回清單")!.click();
    await wait(() => !!button(".openReturns") && entries(card) === remaining);
    if (document.querySelectorAll(card).length !== 1) throw Error("Duplicate active return lists");
    button(".openReturns").click();
    await wait(() => entries(panel) === remaining);
    toggle().click();
    await wait(() => !document.querySelector(panel));
    button('button[aria-label="清除追問脈絡"]').click();
    await wait(() => !document.querySelector(".openReturns, .returnCard"));
    verifyCounts(false);
    toggle().click();
    await wait(() => entries(panel) === remaining);
    return;
  }

  enterText(input, draft);
  await wait(() => !send().disabled);
  verifyCounts(true);
  toggle().click();
  await wait(() => entries(panel) === all);
  if (!button('.taskRow[data-task="RTN-105"] .jumpTask') || document.querySelector(".returnList .proposal"))
    throw Error("Return panel hid an outstanding review or copied an editor");
  if (document.querySelector(editor("RTN-101", ".proposal textarea")))
    throw Error("The test requires an older draft outside the visible message window");
  ready().click();
  await wait(() => !document.querySelector(panel) &&
    !!document.activeElement?.matches(editor("RTN-101", ".proposal textarea")));
  if ((document.activeElement as HTMLTextAreaElement).value !== initial.cases["RTN-101"].review?.draft)
    throw Error("Wrong reviewed draft selected");
  const edited = document.activeElement as HTMLTextAreaElement;
  const text = "未送出的轉回編輯";
  const delay = document.querySelector<HTMLInputElement>(editor("RTN-101", ".followupControls input"))!;
  enterText(edited, text);
  enterText(delay, "23");
  await wait(() => edited.value === text && delay.value === "23");
  const keepEdits = () => {
    if (!edited.isConnected || edited.value !== text || !delay.isConnected || delay.value !== "23")
      throw Error("An older reviewed draft or uncommitted follow-up interval was lost");
  };
  button(".backToReturns").click();
  await wait(() => entries(panel) === all && document.activeElement === ready());
  keepEdits();
  toggle().click();
  await wait(() => !document.querySelector(panel));
  await unchanged();
  if ((await read()).agent.messages.length) throw Error("The proactive list added a message");

  enterText(input, "哪些單可以轉回？");
  await wait(() => input.value === "哪些單可以轉回？" && !send().disabled);
  send().click();
  await wait(() => !input.value && entries(card) === all);
  keepEdits();
  enterText(input, draft);
  await wait(() => !send().disabled);
  const minutes = () => document.querySelector<HTMLInputElement>(editor("RTN-102", ".followupControls input"));
  const visitCheck = async () => {
    check().click();
    await wait(() => !!minutes() && document.activeElement === minutes());
    await unchanged();
  };
  await visitCheck();
  button(".backToReturns").click();
  await wait(() => entries(card) === all && document.activeElement === check());
  await visitCheck();
  enterText(minutes()!, "15");
  await wait(() => minutes()?.value === "15" && !!button(editor("RTN-102", ".recordReply:enabled")));
  button(editor("RTN-102", ".recordReply")).click();
  await wait(() => entries(card) === remaining && !!document.querySelector(editor("RTN-102", ".undoReply")));
  verifyCounts(false);
  button(".backToReturns").click();
  await wait(() => !!document.activeElement?.matches('.returnCard .returnJump[data-case="RTN-101"]'));
  keepEdits();
  if (input.value !== draft) throw Error("Recording a reply discarded the pending question");
}
