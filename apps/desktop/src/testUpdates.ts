import type { Board } from "./main";

// The runner starts two binaries with the same isolated ADE_TEST_HOME.
// Only the desktop's normal controls are allowed to trigger installation.
export async function testUpdates(
  scenario: string, initial: Board,
  wait: (test: () => boolean) => Promise<void>,
  done: (test: () => boolean | Promise<boolean>) => Promise<void>,
  read: () => Promise<Board>,
  enter: (el: HTMLInputElement, text: string) => void,
) {
  const command = "值班有什麼";
  const badge = () => document.querySelector<HTMLElement>("[data-update-badge]");
  const center = () => document.querySelector<HTMLElement>("[data-update-state]");
  const state = () => center()?.dataset.updateState;
  const status = () => center()?.querySelector<HTMLElement>("[role=status]")?.innerText ?? "";
  const button = (action: string) =>
    center()?.querySelector<HTMLButtonElement>('[data-action="' + action + '-update"]');
  const toggle = () => document.querySelector<HTMLInputElement>(".notifyCompleted");
  const notes = (kind: string) => {
    const card = center()?.querySelector<HTMLElement>('[data-release="' + kind + '"]');
    const version = card?.dataset.version;
    if (!card?.getClientRects().length || !version || !/^\d+\.\d+\.\d+$/.test(version) ||
        !card.querySelector("h3")?.innerText.includes("v" + version) ||
        !/[\u4e00-\u9fff]/.test(card.querySelector("li")?.innerText ?? ""))
      throw Error("Missing visible " + kind + " version or release notes");
    return version;
  };
  async function settle(expected: string) {
    await done(() => ["error", "available", "latest", "opened", "idle", "unconfigured"].includes(state() ?? ""));
    if (state() !== expected) throw Error("Expected " + expected + ", saw " + state() + " " + status());
  }
  function checkSaved(b: Board) {
    const receipt = b.agent.messages.find(m => m.question === command && m.page?.[0] === "open");
    if (!receipt?.topics.length || !receipt.topics.every(id => !!b.cases[id]?.title) ||
        !receipt.topics.some(id => !b.cases[id].alert) || !b.config.notify_completed ||
        b.config.native || b.model.cloud_chat || b.pending.length)
      throw Error("Settings, local command or linked tickets did not survive the update");
  }

  if (initial.model.company || initial.model.cloud_chat || initial.config.native)
    throw Error("Updates require the isolated local workspace");
  if (scenario === "upgrade") {
    const input = document.querySelector<HTMLInputElement>(".composer input")!;
    const send = () => document.querySelector<HTMLButtonElement>('.composer button[aria-label="送出追問"]')!;
    enter(input, command);
    await wait(() => input.value === command && !send().disabled);
    send().click();
    await wait(() => !input.value && !!document.querySelector('.workOverview[data-query="open"] [data-topic]'));
  } else if (scenario === "restarted") {
    checkSaved(initial);
    await wait(() => !!document.querySelector('.workOverview[data-query="open"] [data-topic]'));
  }
  await wait(() => !!badge()?.getClientRects().length);
  badge()!.closest("button")!.click();
  await wait(() => !!center()?.getClientRects().length && !!toggle());
  const current = notes("current");
  if (scenario === "restarted") {
    await settle("latest");
    if (!status().includes("最新版本") || !toggle()!.checked || badge()!.dataset.updateBadge || button("install"))
      throw Error("New desktop did not show the saved setting and current release");
    return;
  }

  if (scenario === "busy") {
    // Finish downloading before holding a live local question. The runner
    // only releases the worker after both the UI and host have refused.
    await settle("available");
    const version = notes("available");
    const id = Object.values(initial.cases).find(c => !c.alert && !c.closed)!.id;
    const question = id + " 目前進度如何？";
    const invoke = window.__TAURI__.core.invoke;
    if (button("install")?.disabled !== false) throw Error("Busy test did not start idle");
    await invoke("action", {op:"agent",id:"",value:question});
    await done(async () => {
      const b = await read();
      return b.model.question === question && b.model.status === "正在查詢" &&
        button("install")?.disabled === true;
    });
    if (!center()?.querySelector("#installer-hint")?.textContent?.includes("稍後再安裝"))
      throw Error("Busy test missing installation warning");
    const refusal = await invoke<string>("install_update", {version}).then(() => "", e => String(e));
    if (!refusal.includes("目前有調查或追問進行中") || (await read()).model.question !== question)
      throw Error("Busy test did not reject direct install while preserving the question");
    await invoke("rendered", {step:86});
    await done(async () => !(await read()).model.question && button("install")?.disabled === false);
    const answer = (await read()).agent.messages.find(m => m.question === question);
    if (!answer?.topics.includes(id) || !answer.evidence.length || !answer.text.includes("來源摘要") ||
        state() !== "available" || notes("available") !== version || notes("current") !== current)
      throw Error("Busy test did not restore the same offer and finish the local question");
    return;
  }

  const failures = new Map([
    ["offline", "無法讀取更新來源"], ["denied", "更新來源拒絕存取"],
    ["tamper", "套件與發布記錄不符"], ["signature", "發布簽章無效"],
  ]);
  const reason = failures.get(scenario);
  if (reason) {
    const rejected = async () => {
      await settle("error");
      if (!status().includes(reason) || button("install") || badge()!.dataset.updateBadge ||
          button("check")?.disabled !== false || notes("current") !== current)
        throw Error("Unsafe or unexpected " + scenario + " response " + status());
    };
    await rejected();
    // Both requests may complete before a WebView frame is painted.
    let changed = false;
    const observer = new MutationObserver(() => { changed = true; });
    observer.observe(center()!, {attributes: true, attributeFilter: ["data-update-state"]});
    try {
      button("check")!.click();
      await wait(() => changed);
      await rejected();
    } finally {
      observer.disconnect();
    }
    return;
  }
  if (scenario !== "upgrade") throw Error("Unknown update scenario");
  if (!toggle()!.checked) toggle()!.click();
  await done(async () => (await read()).config.notify_completed);
  checkSaved(await read());
  await settle("available");
  const next = notes("available");
  const parts = current.split(".").map(Number);
  const delta = next.split(".").map((part, i) => Number(part) - parts[i]).find(n => n !== 0);
  if (!delta || delta <= 0 || badge()!.dataset.updateBadge !== next ||
      !status().includes("通過驗證") || button("install")?.innerText.trim() !== "安裝更新")
    throw Error("No verified upgrade from " + current + " to " + next);
  button("defer")!.click();
  await wait(() => state() === "later");
  if (button("install") || badge()!.dataset.updateBadge !== next || !status().includes(next))
    throw Error("Deferring lost the release or allowed an unintended install");
  button("show")!.click();
  await done(() => state() === "available" && button("install")?.disabled === false);
  if (notes("available") !== next) throw Error("Release changed while waiting");
  button("install")!.click();
  await done(() => state() === "opened" || state() === "error");
  if (state() !== "opened" || !status().includes("已安裝") || !status().includes(next) ||
      button("install") || button("check")?.disabled !== true || notes("current") !== current)
    throw Error("Installation did not finish as expected " + status());
  checkSaved(await read());
}
