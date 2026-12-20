import type {Board} from "./main";

// The loopback MCP fixture holds each snapshot until the preceding view has
// been inspected. No timing assumptions about app startup or WebView polling.
export async function testCompanyAssignments(
  initial: Board, wait: (test: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enter: (el: HTMLInputElement, text: string) => void, release: (step:number) => Promise<void>,
) {
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]')!;
  const command = "值班有什麼";
  const both = ["OPS-101", "OPS-102"];
  const noDispatch = (b:Board) => {
    if (!b.model.company || b.model.generation || b.model.question || b.model.subscription ||
        b.model.queued.length || b.pending.length || Object.values(b.cases).some(c => Object.keys(c.sessions).length))
      throw Error("Listing assigned work dispatched a model, wrote to the outbox or used a personal workspace");
  };
  async function overview(b:Board, ids:string[], hint:string) {
    noDispatch(b);
    const status = b.assignments!;
    if (status.count !== ids.length || Object.keys(b.cases).sort().join() !== ids.join())
      throw Error("Incorrect assigned cases for " + status.state);
    const serial = b.agent.messages.at(-1)?.number ?? 0;
    enter(input, command);
    await wait(() => input.value === command && !send().disabled);
    send().click();
    await wait(() => !input.value);
    const after = await read();
    noDispatch(after);
    const reply = after.agent.messages.at(-1);
    if (!reply || reply.number <= serial || reply.question !== command || reply.page?.[0] !== "open" ||
        [...reply.topics].sort().join() !== ids.join())
      throw Error("Missing or incorrect assigned-work receipt for " + status.state);
    const card = () => document.querySelector<HTMLElement>(
      `.msg[data-line="agent-${reply.number}"] .workOverview[data-query="open"]`);
    await wait(() => !!card()?.querySelector(`.assignmentStatus[data-state="${status.state}"]`));
    const page = card()!;
    const badge = page.querySelector<HTMLElement>(".assignmentStatus")!;
    const links = Array.from(page.querySelectorAll<HTMLElement>(".topicLinks [data-topic]"));
    if (!badge.getClientRects().length || !badge.innerText.includes(hint) ||
        links.map(link => link.dataset.topic).sort().join() !== ids.join() ||
        links.some(link => !link.innerText.includes(b.cases[link.dataset.topic!].title)))
      throw Error("Wrong duty list or missing company status for " + status.state + ": " + page.innerText);
    if (status.state !== "ready" && /已確認目前沒有公司未結工單|目前共 0 件/.test(page.innerText))
      throw Error("An uncertain snapshot was shown as confirmed empty");
    if (status.state === "partial" || status.state === "unavailable") {
      if (!badge.innerText.includes("上次成功") ||
          badge.querySelector<HTMLTimeElement>("time[datetime]")?.dateTime !== new Date(status.at*1000).toISOString())
        throw Error("The retained company list lost the last successful polling time");
    }
  }

  async function next(step:number, state:string, count:number, previous=0) {
    await release(step);
    for (let i = 0; i < 120; i++) {
      const b = await read();
      if (b.assignments?.state === state && b.assignments.count === count &&
          (state !== "ready" || b.assignments.at > previous)) return b;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error("No company snapshot for step " + step + " (" + state + ")");
  }
  if (initial.assignments?.state !== "loading") throw Error("Expected loading before first complete snapshot");
  const checkEmptyPicker = async (unknown: boolean) => {
    const mine = document.querySelector<HTMLButtonElement>('[data-shift-group="mine"]')!;
    const picker = () => document.querySelector<HTMLElement>(".shiftPicker");
    const expected = unknown ? "暫無可顯示的資料" : "目前沒有需要你處理的案件";
    const before = (await read()).agent.messages.length;
    mine.click();
    await wait(() => !!picker()?.getClientRects().length && !!picker()?.innerText.includes(expected));
    if (!document.querySelector(".messages")?.getClientRects().length || !input.getClientRects().length ||
        !!document.querySelector(".shiftWarning")?.getClientRects().length !== unknown || picker()?.querySelector("[data-shift-id]"))
      throw Error("Empty picker hid chat, exposed a withdrawn Ticket, or misreported the source");
    mine.click();
    await wait(() => !picker()?.getClientRects().length);
    const after = await read();
    noDispatch(after);
    if (after.agent.messages.length !== before) throw Error("Opening an empty picker sent a message");
  };
  await checkEmptyPicker(true);
  await overview(initial, [], "正在讀取公司工單");
  const first = await next(51, "ready", 2);
  await overview(first, both, "公司未結工單 2 件");
  const c = first.cases[both[0]];
  const shortcut = () => document.querySelector<HTMLButtonElement>('.msg[data-current] [data-jira="' + c.id + '"]');
  const expectDenied = async (version = c.source_version) => {
    try {
      await window.__TAURI__.core.invoke("open_jira_ticket", {id:c.id, opened:c.opened, version});
    } catch (err) {
      if (String(err).includes("無法核對這張 Ticket")) return;
      throw err;
    }
    throw Error("Stale or withdrawn assignment opened");
  };
  await wait(() => !!shortcut());
  shortcut()!.click();
  await wait(() => shortcut()?.dataset.state === "requested");
  if (JSON.stringify(first).includes("jira.example.invalid")) throw Error("Jira hostname sent to the WebView");
  await expectDenied("other-version");
  const again = await next(52, "ready", 2, first.assignments!.at);
  noDispatch(again);
  const at = again.assignments!.at;
  const partial = await next(53, "partial", 2);
  await overview(partial, both, "公司工單清單不完整");
  if (shortcut()) throw Error("Jira shortcut remained after incomplete response");
  await expectDenied();
  const offline = await next(54, "unavailable", 2);
  await overview(offline, both, "公司工單來源無法連線");
  for (const b of [again, partial, offline]) {
    if (b.assignments!.at !== at || both.some(id => b.cases[id]?.title !== first.cases[id].title ||
        b.cases[id].update?.seq !== first.cases[id].update?.seq))
      throw Error("A replay or failed poll changed the last good snapshot or repeated an assignment");
  }
  const restored = await next(55, "ready", 1, at);
  await overview(restored, ["OPS-102"], "公司未結工單 1 件");
  if (document.querySelector(".messages")?.textContent?.includes("OPS-101"))
    throw Error("The reassigned ticket remained visible in an old message");
  await expectDenied();
  const denied = await next(56, "denied", 0);
  await checkEmptyPicker(true);
  await overview(denied, [], "公司工單存取已拒絕");
  if (denied.assignments!.at || /OPS-10[12]|結帳重試/.test(document.querySelector(".messages")!.textContent!))
    throw Error("Access denial left a previous assignment visible");
  const recovered = await next(57, "ready", 1, restored.assignments!.at);
  await overview(recovered, ["OPS-102"], "公司未結工單 1 件");
  const empty = await next(58, "ready", 0, recovered.assignments!.at);
  await checkEmptyPicker(false);
  await overview(empty, [], "已確認目前沒有公司未結工單");
  if (/OPS-10[12]|OPS-999|付款失敗/.test(document.querySelector(".messages")!.textContent!))
    throw Error("The confirmed empty list exposed a removed or partial ticket");
}
