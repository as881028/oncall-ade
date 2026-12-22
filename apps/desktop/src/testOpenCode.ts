import type {Board} from "./main";

// The isolated fixture holds both initial requests until their sessions overlap.
// All actions below go through the actual WebView controls.
export async function testOpenCode(
  wait: (test: () => boolean) => Promise<void>,
  read: () => Promise<Board>,
  enter: (el: HTMLInputElement | HTMLTextAreaElement, value: string) => void,
) {
  const {model,config} = await read();
  if(config.scenario === "run-isolation") {const {testRunIsolation}=await import("./testRunIsolation");return testRunIsolation(wait,read,enter);}
  if (/^gap-entry:[a-z]+:verbatim:/.test(config.scenario)) {
    const {testVerbatimFinal}=await import("./testSopComparisonNote");
    return testVerbatimFinal(wait,read,enter,config.scenario);
  }
  if (/^gap-entry:(sop|comparison):note-contract:/.test(config.scenario)) {
    const {testSopComparisonNote}=await import("./testSopComparisonNote");
    return testSopComparisonNote(wait,read,enter,config.scenario);
  }
  if (config.scenario.startsWith("gap-entry:")) {
    const {testProductionGaps}=await import("./testProductionGaps");
    return testProductionGaps(wait,read,enter,config.scenario);
  }
  if (config.scenario.startsWith("journey-evidence:")) {
    const {testJourneyEvidence}=await import("./testJourneyBoundaries");
    return testJourneyEvidence(wait,read,enter,config.scenario);
  }
  if (config.scenario.startsWith("journey-boundary:")) {
    const {testJourneyBoundaries}=await import("./testJourneyBoundaries");
    return testJourneyBoundaries(wait,read,enter,config.scenario);
  }
  if (config.scenario.startsWith("personal-journey:")) {
    const {testLegacyJourneys}=await import("./testLegacyJourneys");
    return testLegacyJourneys(wait,read,enter,config.scenario);
  }
  if (config.scenario.startsWith("local-input:") || config.scenario.startsWith("local-input-restart:") || config.scenario.startsWith("local-question-restart:") || config.scenario.startsWith("local-negative:")) {
    const {testLocalInput}=await import("./testLocalInput");
    return testLocalInput(wait,read,enter,config.scenario);
  }
  if (config.scenario.startsWith("local-quotes") || config.scenario.startsWith("persistent-proof")) {
    const {testLocalQuotes} = await import("./testLocalQuotes");
    return testLocalQuotes(wait, read, config.scenario);
  }
  if (config.scenario.startsWith("entry-acceptance:")) {
    const {testEntryAcceptance} = await import("./testEntryAcceptance");
    return testEntryAcceptance(wait, read, enter, config.scenario);
  }
  if (config.scenario === "shift-picker") {
    const {testPickerOpenCode} = await import("./testPickerOpenCode");
    return testPickerOpenCode(wait,read);
  }
  if (model.company) {
    const {testCompanyOpenCode} = await import("./testCompanyOpenCode");
    return testCompanyOpenCode(wait, read, enter);
  }
  if (model.cloud_chat) {
    const {testPersonalOpenCode} = await import("./testPersonalOpenCode");
    return testPersonalOpenCode(wait, read, enter);
  }
  const first = "CI-3142", second = "REL-4827";
  const pane = () => document.querySelector<HTMLElement>("[data-native-case]");
  const input = () => pane()?.querySelector<HTMLInputElement>(".compose input");
  const button = (action: string) => pane()?.querySelector<HTMLButtonElement>(`[data-native="${action}"]`);
  const state = () => pane()?.dataset.state;
  async function expect(label: string, check: () => boolean) {
    try { await wait(check); }
    catch {
      throw Error("OpenCode UI " + label + " (" + state() + ") " +
        (pane()?.querySelector("[role=alert]")?.textContent ?? pane()?.innerText ?? "").slice(0, 500));
    }
  }
  async function fromList(id: string) {
    const ticket = Array.from(document.querySelectorAll<HTMLButtonElement>(".queue .ticket"))
      .find(el => el.innerText.includes(id));
    if (!ticket) throw Error("Missing ticket " + id);
    ticket.click();
    await expect("select " + id, () => !!document.querySelector(".hero")?.textContent?.includes(id));
    const tab = Array.from(document.querySelectorAll<HTMLButtonElement>(".tabs button"))
      .find(el => el.innerText.trim() === "OpenCode");
    if (!tab) throw Error("Missing OpenCode tab");
    tab.click();
    await expect("open " + id, () => pane()?.dataset.nativeCase === id);
  }
  async function send(op: string, question: string) {
    await expect("composer", () => !!input() && !input()!.disabled);
    enter(input()!, question);
    await expect(op, () => button(op)?.disabled === false && input()!.value === question);
    const control = button(op)!;
    control.click();
    control.click();
    await expect("accept " + question, () => state() === "running" ||
      (state() === "done" && !!pane()?.querySelector("article")?.textContent?.includes(question)));
  }
  async function completed(id: string, ms: number, question: string) {
    await expect("complete " + id, () => state() === "done" && !!button("review"));
    const original = () => pane()?.querySelector<HTMLElement>('[data-native-final="'+id+'"] [data-opencode-final-text]');
    const expected = JSON.stringify({conclusion:id+" 服務延遲", evidence:[id+" 工單延遲",id+" 監控 "+ms+"ms"],
      gaps:["未確認影響人數"],next:"確認影響範圍"});
    await expect("original " + id, () => !!original()?.getClientRects().length && original()?.textContent===expected);
    if (original()!.childElementCount) throw Error("Original text interpreted as markup");
    const article = pane()!.querySelector<HTMLElement>("article")!;
    const evidence = Array.from(article.querySelectorAll(".proofRow"), row => row.textContent);
    const tools = article.querySelector("[data-tools]")?.textContent || "";
    if (article.dataset.round !== "1" || !article.innerText.includes(question) ||
        !article.innerText.includes("watcher") || !article.innerText.includes("fixture/analyst") ||
        article.querySelector('[data-part="conclusion"]')?.textContent !== id + " 服務延遲" ||
        article.querySelector('[data-part="gap"]')?.textContent !== "未確認影響人數" ||
        article.querySelector('[data-part="next"]')?.textContent !== "確認影響範圍" ||
        !tools.includes("desk_ticket") || !tools.includes("desk_monitor") ||
        evidence.join("|") !== id + " 工單延遲|" + id + " 監控 " + ms + "ms" ||
        pane()!.textContent!.includes(id === first ? second : first))
      throw Error("Missing or mixed evidence for " + id + " in " + article.innerText);
  }
  const ask = (id: string) => "請用工單與監控工具核對 " + id + " 的現況和處理建議。";
  const chat = document.querySelector<HTMLInputElement>(".composer input")!;
  const route = () => document.querySelector<HTMLButtonElement>(".composer .ocRoute");
  enter(chat, "請查 " + first + " 和 " + second);
  await expect("route button", () => route()?.disabled === false);
  route()!.click();
  await expect("ambiguous target", () => !!document.querySelector('.composer [role="alert"]'));
  if (pane() || !chat.value) throw Error("Ambiguous handoff moved the draft");
  enter(chat, ask(first));
  await expect("chat route", () => route()?.disabled === false && chat.value === ask(first));
  route()!.click();
  await expect("detected", () => pane()?.dataset.nativeCase === first &&
    !!pane()?.querySelector('.ocEnvironment[data-ready="true"]'));
  if (state() !== "idle" || chat.value || input()?.value !== ask(first))
    throw Error("The handoff did not move just one editable draft");
  const env = pane()!.querySelector(".ocEnvironment")!;
  if (!["watcher","fixture/analyst","review-evidence","desk"].every(value => env.textContent?.includes(value)))
    throw Error("Incomplete OpenCode environment " + env.textContent);
  await send("start", ask(first));
  await fromList(second);
  if (state() !== "idle" || input()?.value) throw Error("Another case took over the investigation");
  await send("start", ask(second));
  await completed(second, 608, ask(second));
  const home = Array.from(document.querySelectorAll<HTMLButtonElement>(".sidebar button"))
    .find(el => el.innerText.includes("值班對話"))!;
  home.click();
  const resume = () => document.querySelector<HTMLButtonElement>(`[data-native-resume="${first}"]`);
  await expect("chat review shortcut", () => !!resume()?.getClientRects().length && !!resume()?.innerText.includes("待覆核"));
  resume()!.click();
  await expect("reopen first", () => pane()?.dataset.nativeCase === first);
  await completed(first, 231, ask(first));
  await send("follow", "還缺哪些資訊？");
  await completed(first, 231, "還缺哪些資訊？");
  if (pane()!.querySelectorAll("article").length !== 2) throw Error("Lost the first answer");
  button("review")!.click();
  await expect("review", () => !!pane()?.innerText.includes("已覆核") && !button("review"));
  button("toggle")!.click();
  await send("start", "請再次核對 CI-3142。");
  await expect("second round", () => !!pane()?.innerText.includes("第 2 輪") && button("cancel")?.disabled === false);
  button("cancel")!.click();
  await expect("cancel", () => state() === "cancelled" && !button("cancel"));
  home.click();
  const entry = () => document.querySelector<HTMLButtonElement>(`[data-native-open="${second}"]`);
  await expect("chat entry", () => !!entry()?.getClientRects().length);
  if (resume()) throw Error("Cancelled case still pending in chat");
  entry()!.click();
  await expect("reopen second", () => pane()?.dataset.nativeCase === second);
  await completed(second, 608, ask(second));
  const b = await read();
  if (b.model.cloud_chat || b.model.subscription || b.model.question || b.model.queued.length ||
      b.agent.messages.length || b.pending.length)
    throw Error("Native investigation leaked to a different route");
}
