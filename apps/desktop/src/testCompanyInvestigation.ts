import type {Board} from "./main";

// The companion loopback fixture answers only after each in-flight state
// was observed through both the WebView and a read of the live board.
export async function testCompanyInvestigation(
  wait: (predicate: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enter: (el: HTMLInputElement, text: string) => void, release: (step:number) => Promise<void>,
) {
  const id = "OPS-101";
  const current = '.msg[data-current][data-case="' + id + '"]';
  const find = (selector:string) => document.querySelector<HTMLElement>(selector);
  const enabled = (selector:string) => document.querySelector<HTMLButtonElement>(selector + ":enabled");
  const navigate = (page:string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".sidebar button"))
    .find(button => button.innerText.includes(page))!.click();
  async function expect(step:string, check:()=>boolean) {
    try { await wait(check); }
    catch {
      const b = await read();
      throw Error("Investigation " + step + " (" + b.model.status + ", " + b.cases[id]?.sessions.standard?.state + ")");
    }
  }
  async function send(text:string) {
    const chat = document.querySelector<HTMLInputElement>(".composer input")!;
    const action = '.composer button[aria-label="送出追問"]';
    enter(chat, text);
    await expect("enter question", () => chat.value === text && !!enabled(action));
    enabled(action)!.click();
  }
  async function check(n:number, question?:string) {
    const result = "第 " + n + " 次核對，付款服務延遲";
    const evidence = "MCP read_incident · OPS-101 延遲 " + (400 + n) + " ms";
    await expect("running " + n, () => !!find(current + '[data-line="waiting"] .pendingCheck')
      ?.textContent?.includes("MCP read_incident"));
    const running = await read();
    const job = running.cases[id].sessions.standard;
    if (job?.state !== "running" || !job.agent_dispatch || !running.model.subscription || !running.model.company ||
        running.model.executing?.[0] !== id || running.model.executing[1] !== job.generation ||
        running.model.sent?.cases?.join() !== id || (question && !running.model.question.includes(question)) ||
        document.querySelectorAll(current).length !== 1 || enabled(current + " [data-investigate]"))
      throw Error("The chat and Ticket did not share a running investigation " + n);
    await release(60 + n);
    await expect("answer " + n, () => find(current + ' [data-part="conclusion"]')?.textContent === result);
    const done = await read();
    const session = done.cases[id].sessions.standard;
    const turn = session.turns.at(-1);
    const answers = done.agent.messages.filter(m => m.text === result);
    const shown = Array.from(document.querySelectorAll('.messages [data-part="conclusion"]'))
      .filter(item => item.textContent === result);
    if (session.state !== "done" || session.generation !== job.generation || session.turns.length !== n ||
        turn?.answer !== result || !turn.evidence.includes(evidence) || answers.length !== 1 ||
        answers[0].topics.join() !== id || answers[0].question !== turn.question || turn.chat_message !== answers[0].number ||
        !answers[0].evidence.includes(evidence) || shown.length !== 1 ||
        document.querySelectorAll(current).length !== 1 || !find(current + " .proofList")?.textContent?.includes(evidence) ||
        done.cases["OPS-102"].sessions.standard || done.pending.length)
      throw Error("Wrong or duplicate Ticket result " + n);
  }

  navigate("設定");
  await expect("model selector", () => !!find(".chatModel"));
  const mode = document.querySelector<HTMLSelectElement>(".chatModel")!;
  if (mode.querySelector('option[value="subscription"]')) throw Error("Company can select a personal subscription");
  mode.value = "company";
  mode.dispatchEvent(new Event("change", {bubbles:true}));
  await expect("company mode", () => !!find(".chatTop")?.textContent?.includes("公司主 Agent"));
  navigate("值班對話");
  const investigate = '[data-investigate="' + id + '"]';
  await expect("assigned", () => !!enabled(current + " .contextActions " + investigate));
  enabled(current + " .checkStatus")!.click();
  await expect("local status", () => !!find('.caseStatus[data-case="' + id + '"]'));
  const before = await read();
  if (before.model.question || before.cases[id].sessions.standard) throw Error("Status dispatched a worker");

  const cardButton = enabled(current + " .contextActions " + investigate)!;
  cardButton.click();
  cardButton.click();
  await check(1);
  const general = "請分析 OPS-101 延遲原因及影響";
  await send(general);
  await check(2, general);
  enabled(current + " .askCase")!.click();
  await expect("scope", () => !!find("#questionScope")?.textContent?.includes(id));
  const scoped = "請再次調查付款服務並補充依據";
  await send(scoped);
  await check(3, scoped);
  enabled(current + " .byline button")!.click();
  const action = ".investigation .compose " + investigate;
  await expect("detail history", () => !!enabled(action) &&
    document.querySelectorAll('.investigation article [data-part="conclusion"]').length === 3);
  const detail = document.querySelector<HTMLInputElement>(".investigation .compose input")!;
  const follow = "請查證新的延遲數據";
  enter(detail, follow);
  await expect("detail draft", () => detail.value === follow && !!enabled(action));
  enabled(action)!.click();
  await expect("detail running", () => !!find('.investigation article[aria-live]'));
  await check(4, follow);
  await expect("detail result", () => !!find("#evidence .proofList")?.textContent?.includes("OPS-101 延遲 404 ms"));
  navigate("值班對話");
  await expect("result visible in chat", () => !!find(current)?.getClientRects().length);
}
