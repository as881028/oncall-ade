import type {Board} from "./main";

// Both routes start with the same question in flight and the same unsent edits.
export async function testDetailResult(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
  done: (check: () => Promise<boolean>) => Promise<void>, rendered: (step: number) => Promise<void>,
) {
  const mode = initial.config.scenario, baseline = mode === "detail-result-baseline";
  const question = "ASK-101 目前進度如何？";
  const command = "下一筆尚未送出的本機指令", draft = "確認建置的剩餘時間";
  const button = (selector:string) => document.querySelector<HTMLButtonElement>(selector);
  const link = () => button(".detailQuestionResult"), back = () => button(".returnToDetail");
  const result = () => button(".chatTop .questionResult");
  const wait = async (step:string, check:()=>boolean) => {
    try { await until(check); }
    catch { throw Error(mode + " timeout at " + step); }
  };
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  await wait("OpenCode", () => !!document.querySelector(".chatTop")?.textContent?.includes("主 Agent · OpenCode"));
  enterText(input, question);
  await wait("send", () => input.value === question && !!button(".composer button.primary:enabled"));
  button(".composer button.primary")!.click();
  await done(async () => (await read()).model.status === "OpenCode 調查中");
  await wait("local mode", () => !input.value && !!document.querySelector(".composer .localMode"));
  enterText(input, command);
  await wait("command draft", () => input.value === command);
  button('.msg[data-current][data-case="ASK-102"] .byline button')!.click();
  const inDetail = () => !!document.querySelector<HTMLElement>(".detail .hero small")?.innerText.includes("ASK-102") &&
    !!document.querySelector(".detail")?.getClientRects().length;
  await wait("open second ticket", inDetail);
  const search = document.querySelector<HTMLInputElement>(".queue .search input")!;
  enterText(search, "102");
  const filter = (name:string, value:string) => {
    const menu = document.querySelector<HTMLSelectElement>(`.queue select[aria-label="${name}"]`)!;
    menu.value = value;
    menu.dispatchEvent(new Event("change", {bubbles:true}));
    return menu;
  };
  const team = filter("團隊", "平台"), env = filter("環境", "stage");
  await wait("filter", () => document.querySelectorAll(".queue .ticket").length === 1 && inDetail());
  const editor = document.querySelector<HTMLInputElement>(".investigation .compose input")!;
  const history = document.querySelector<HTMLElement>(".investigation > .scroll")!;
  enterText(editor, draft);
  await wait("draft and scrollable evidence", () => editor.value === draft && history.scrollHeight > history.clientHeight + 128);
  editor.focus();
  editor.setSelectionRange(2, 6);
  history.scrollTop = 128;
  const checkDetail = () => {
    if (!inDetail() || !search.isConnected || search.value !== "102" || team.value !== "平台" || env.value !== "stage" ||
        document.querySelectorAll(".queue .ticket").length !== 1 || !history.isConnected || history.scrollTop !== 128)
      throw Error("Lost the filtered ticket or the evidence position");
    if (document.activeElement !== editor || editor.value !== draft || editor.selectionStart !== 2 || editor.selectionEnd !== 6)
      throw Error("Lost the investigation draft, focus or selection");
    if (!input.isConnected || input.value !== command) throw Error("Lost the command draft");
  };
  checkDetail();
  if (link() || result() || back()) throw Error("Premature reply shortcut");
  await rendered(4);
  await done(async () => !(await read()).model.question);
  const before = await read(), reply = before.agent.messages.at(-1)!;
  const row = () => document.querySelector<HTMLElement>(`.msg[data-line="agent-${reply.number}"]`);
  await wait("delayed reply", () => !!row()?.textContent?.includes("OpenCode 未取得本輪可核對的工具證據"));
  if (reply.question !== question || !reply.sent) throw Error("Lost the original question");
  if (!baseline) await wait("detail shortcut", () => !!link()?.getClientRects().length);
  checkDetail();
  let clicks = 0;
  const count = () => clicks++;
  document.addEventListener("click",count,true);
  if (baseline) {
    button("nav.sidebar > button")!.click();
    await wait("chat shortcut", () => !!result()?.getClientRects().length);
    result()!.click();
  } else {
    const shortcut = link()!;
    // A scripted click skips the browser's normal mouse-down focus change.
    if (shortcut.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true}))) shortcut.focus();
    shortcut.click();
  }
  await wait("exact reply", () => !result() && !!row()?.getClientRects().length && document.activeElement === row());
  document.removeEventListener("click",count,true);
  await rendered(clicks);
  if (input.value !== command || !document.querySelector(".composer .localMode") || link()?.getClientRects().length)
    throw Error("Command draft changed or shortcut remained visible");
  if (baseline) {
    if (back()) throw Error("Ordinary navigation left a return target");
  } else {
    await wait("return link", () => !!back()?.getClientRects().length);
    // Clicking the already selected page is not a change of destination.
    button("nav.sidebar > button.active")!.click();
    await new Promise(resolve => setTimeout(resolve, 550));
    if (!back()?.getClientRects().length || !editor.isConnected)
      throw Error("Reselecting the current chat abandoned the ticket editor");
    back()!.click();
    await wait("restore detail", () => inDetail() && document.activeElement === editor);
    checkDetail();
    // Cross two normal board refreshes to catch reappearing shortcuts.
    await new Promise(resolve => setTimeout(resolve, 1000));
    checkDetail();
    if (link() || result() || back()) throw Error("Consumed shortcut appeared again");
  }
  const after = await read();
  if (JSON.stringify(after.agent) !== JSON.stringify(before.agent) ||
      JSON.stringify(after.cases) !== JSON.stringify(before.cases))
    throw Error("Reading the result changed the conversation or investigations");
}
