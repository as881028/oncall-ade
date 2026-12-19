import type { Board } from "./main";

export async function testFirstTask(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const urgent = "TOP-100", edited = "TOP-101", restored = "TOP-102";
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const draft = "優先建議未送出的問題";
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const message = (n: number) => '.msg[data-line="agent-' + n + '"]';
  const card = () => document.querySelector<HTMLElement>(".firstTask");
  const jump = () => button(".firstTask button.firstTaskJump");
  const selected = (id: string, kind: string) =>
    jump()?.dataset.firstId === id && jump()?.dataset.targetKind === kind;
  const latest = async (n: number) => {
    await wait(() => !!document.querySelector(message(n) + " .firstTask"));
    if (document.querySelectorAll(".firstTask").length !== 1)
      throw Error("More than one live priority recommendation");
  };
  const submit = async (n: number, text: string) => {
    enterText(input, text);
    const send = () => button('.composer button[aria-label="送出追問"]:enabled');
    await wait(() => input.value === text && !!send());
    send()!.click();
    await wait(() => !input.value && !!document.querySelector(message(n)));
  };
  const unchanged = async () => {
    const b = await read();
    if (JSON.stringify(b.cases) !== JSON.stringify(initial.cases) || b.model.generation ||
        b.model.question || b.pending.length || b.model.queued.length)
      throw Error("Reading a recommendation affected a ticket or started an investigation");
  };
  const visit = async (id: string, control: string) => {
    if (jump()?.dataset.firstId !== id) throw Error("Expected first task " + id);
    jump()!.click();
    await wait(() => !!document.activeElement?.matches('.msg[data-current][data-case="' + id + '"] ' + control));
    if (!button(".firstTaskActions .backToFirstTask") || button(".nextOverviewTask, .nextFirstTask"))
      throw Error("Recommendation navigation lost its origin");
  };
  const advance = async (id: string, target: string) => {
    const next = button(".nextFirstTask");
    if (!next || next.dataset.nextId !== id || jump()?.dataset.firstId !== id ||
        !next.getClientRects().length || !next.innerText.includes(id) ||
        !next.innerText.includes(card()!.querySelector("b")!.innerText))
      throw Error("Continuation disagreed with priority " + id);
    next.click();
    await wait(() => !!document.activeElement?.matches(target));
    if (button(".nextFirstTask") || document.querySelectorAll(".firstTaskActions").length !== 1 ||
        !document.activeElement!.closest(".recoveryTicket, .msg")!.querySelector(".backToFirstTask") ||
        input.value !== draft)
      throw Error("Continuation lost the selected ticket, draft or return");
  };
  const back = async (anchor: HTMLElement) => {
    button(".backToFirstTask")!.click();
    await wait(() => document.activeElement === anchor);
    if (!input.isConnected || input.value !== draft) throw Error("Lost the unsent question");
  };
  const deferOrResume = async (id: string) => {
    const action = () => button('.taskRow[data-task="' + id + '"] .deferTask');
    if (!action()) button('.toggleTasks[aria-expanded="false"]')!.click();
    await wait(() => !!action());
    action()!.click();
  };

  if (initial.agent.messages.length) {
    await latest(5);
    if (jump() || input.value || document.querySelector(".messages")!.textContent!.includes(urgent))
      throw Error("Reassignment restored a stale priority or private draft");
    await unchanged();
    return;
  }
  await submit(1, "工作總覽");
  await submit(2, "我現在應該先處理哪一件？");
  await latest(2);
  if (!selected(urgent, "review") || !card()?.querySelector(".firstTaskReason")?.textContent?.includes("嚴重度較高"))
    throw Error("An already-read urgent review should beat a lower-severity unread retry");
  await submit(3, "查狀態 第 2 張");
  if (!document.querySelector(message(3) + ' .caseStatus[data-case="' + edited + '"]'))
    throw Error("Priority query displaced the numbered overview");

  enterText(input, draft);
  await wait(() => input.value === draft);
  button(".moreTools")!.click();
  await wait(() => !!button(".askFirstTask:enabled"));
  button(".askFirstTask")!.click();
  await latest(4);
  await wait(() => !!button(message(2) + " .askFirstAgain:enabled"));
  await visit(urgent, ".reviewPanel label textarea");
  button(message(2) + " .askFirstAgain")!.click();
  await latest(5);
  if (!selected(urgent, "review") || !button(message(4) + " .askFirstAgain") || input.value !== draft)
    throw Error("Refreshing priority changed the recommendation or the draft");
  if (button(".firstTaskActions")) throw Error("Superseded recommendation still offered live actions");
  await back(button(message(4) + " .askFirstAgain")!);

  const original = jump()!;
  await visit(urgent, ".reviewPanel label textarea");
  await back(original);
  await unchanged();
  await visit(urgent, ".reviewPanel label textarea");
  const note = document.activeElement as HTMLTextAreaElement;
  const pending = "原工單尚未送出的覆核筆記";
  enterText(note, pending);
  await wait(() => note.value === pending);
  note.setSelectionRange(2, 5);
  // Restore a more urgent task in the host. Let normal polling refresh the editor.
  await window.__TAURI__.core.invoke("action", {op:"resume_prompt", id:restored,
    value:JSON.stringify(initial.cases[restored].prompt)});
  await wait(() => selected(restored, "review"));
  if (document.activeElement !== note || note.value !== pending || note.selectionStart !== 2 ||
      note.selectionEnd !== 5 || !button(".nextFirstTask")?.textContent?.includes("嚴重度較高"))
    throw Error("Priority update moved focus, lost a selection or did not explain the new task");
  await advance(restored, '.recoveryTicket[data-ticket="' + restored + '"] .reviewPanel label textarea');
  if ((document.activeElement as HTMLTextAreaElement).value) throw Error("Review note leaked to linked ticket");
  await deferOrResume(restored);
  await wait(() => selected(urgent, "review"));
  await advance(urgent, '.msg[data-current][data-case="' + urgent + '"] .reviewPanel label textarea');
  if (document.activeElement !== note || note.value !== pending) throw Error("Lost the first review note");
  await deferOrResume(urgent);
  await wait(() => selected(edited, "retry"));
  const deferredEdit = () => card()?.querySelector<HTMLButtonElement>('[data-priority-id="' + urgent + '"]');
  if (deferredEdit()?.dataset.editKind !== "review" || !deferredEdit()?.innerText.includes("稍後提醒"))
    throw Error("The deferred review was missing or offered as an immediate task");
  await back(card()!);
  await visit(edited, ".recheckCase");
  await deferOrResume(edited);
  await wait(() => !!card() && !jump());
  if (button(".nextFirstTask") || !document.querySelector(".firstTaskActions small"))
    throw Error("Empty recommendation still offered work");
  if (!deferredEdit() || card()!.querySelector(".firstTaskEmpty")?.textContent?.includes(urgent))
    throw Error("The next reminder duplicated a deferred edit or dropped its link");
  await back(card()!);
  await deferOrResume(urgent);
  await wait(() => selected(urgent, "review"));
  if (input.value !== draft || !input.isConnected) throw Error("Changing priorities replaced the draft");
}
