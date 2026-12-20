import type {Board} from "./main";
import {checkResultBadge} from "./testInvestigations";

// Let the ordinary platform worker finish before the operator ever opens a list.
export async function testRequestedInvestigations(
  until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
  done: (check: () => Promise<boolean>) => Promise<void>,
  details: boolean,
) {
  const first = "REQ-101", second = "REQ-102", background = "REQ-103";
  const command = "重查 " + second, draft = "下一張工單的未送出追問";
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const row = (id: string) => '.msg[data-current][data-case="' + id + '"] ';
  const shortcut = () => button(".chatTop .investigationResultsButton");
  const wait = async (step: string, check: () => boolean) => {
    try { await until(check); }
    catch { throw Error("Requested investigation timeout at " + step); }
  };
  const completed = async (id: string, generation: number) => {
    await done(async () => {
      const b = await read(), s = b.cases[id].sessions.standard;
      if (!s || s.state === "running" || s.generation !== generation) return false;
      if (s.state !== "done" || s.turns.length !== 1 || b.model.generation !== generation || "requested" in b.model ||
          b.model.cloud_chat || b.model.question || b.model.queued.length || b.pending.length ||
          b.agent.messages.some(m => m.investigations))
        throw Error("Unexpected dispatch, provider or list before " + id + " finished");
      return true;
    });
    await wait("review " + id, () => !!document.querySelector(row(id) + ".reviewPanel textarea"));
    if (document.querySelector(".investigations")) throw Error("A list opened before request");
  };

  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const send = () => button(".composer button.primary");
  if (!details) {
    // An unsent draft must be enough to enter a command, before even opening a ticket.
    enterText(input,draft);
    await wait("initial draft", () => input.value === draft && !send().disabled);
    await wait("local command available with an idle draft", () => !!button(".composer .localToggle"));
    button(".composer .localToggle").click();
    await wait("separate command", () => !input.value && !!button(".composer .leaveLocal"));
    button(".composer .leaveLocal").click();
    await wait("restored general draft", () => input.value === draft && !send().disabled);
    button(row(first) + ".askCase").click();
    await wait("scoped command switch", () => !!button(".composer .localToggle") && !input.value &&
      !!document.querySelector('.routing[data-scope="' + first + '"]'));
    enterText(input,"追問草稿");
    await wait("scoped draft", () => input.value === "追問草稿" && !send().disabled);
    button(".composer .localToggle").click();
    await wait("separate scoped command", () => !input.value && !!button(".composer .leaveLocal"));
    button(".composer .leaveLocal").click();
    await wait("restore scoped draft", () => input.value === "追問草稿" &&
      !!document.querySelector('.routing[data-scope="' + first + '"]'));
    button(".composer .leaveCase").click();
    await wait("general draft not overwritten", () => input.value === draft);
    enterText(input,"");
    await wait("empty general draft", () => !input.value && send().disabled);
  }
  await completed(background, 1);
  if (shortcut()) throw Error("Automatic investigation was treated as a personal request");
  if (details) {
    button(row(first) + ".byline button").click();
    await wait("ticket detail", () => !!document.querySelector(".detail .hero small")?.textContent?.includes(first));
    const field = document.querySelector<HTMLInputElement>(".investigation .compose input")!;
    enterText(field,"重新查證");
    await wait("check request", () => field.value === "重新查證");
    button(".investigation .compose .primary").click();
  } else button(row(first) + ".recheckCase").click();
  await completed(first, 2);
  if (details) {
    if (document.querySelector(".chatTop")?.getClientRects().length)
      throw Error("Detail request unexpectedly opened chat");
    button("nav.sidebar > button").click();
    await wait("chat visible", () => !!document.querySelector(".chatTop")?.getClientRects().length);
  }
  await wait("button result", () => !!shortcut()?.innerText.includes("調查結果 1 份"));
  checkResultBadge(1,1);

  if (details) {
    enterText(input, draft);
    await wait("draft before local command", () => input.value === draft && !send().disabled);
    if (!button(".composer .localToggle")) throw Error("Local command unavailable with an idle draft");
    button(".composer .localToggle").click();
    await wait("switch to local", () => !!document.querySelector(".composer .localMode") && !input.value);
  }
  enterText(input, command);
  await wait("command", () => input.value === command && !send().disabled);
  send().click();
  await wait("command receipt", () => !input.value);
  if (details) {
    button(".composer .leaveLocal").click();
    await wait("restore prior draft", () => !document.querySelector(".composer .localMode") && input.value === draft);
  } else enterText(input, draft);
  await completed(second, 3);
  await wait("both results", () => !!shortcut()?.innerText.includes("調查結果 2 份") && !shortcut().disabled);
  checkResultBadge(2,2);
  const before = await read();
  if (before.agent.messages.length !== 1 || before.agent.messages[0].question !== command)
    throw Error("Expected only the explicit recheck receipt before results lookup");

  shortcut().click();
  const list = () => document.querySelector<HTMLElement>(".investigations .investigationResults")!;
  await wait("results", () => list()?.querySelectorAll(".investigationResult").length === 2);
  checkResultBadge(2,2);
  const firstTask = list().querySelector<HTMLButtonElement>(".firstResultTask")!;
  await wait("shortcut focuses first task", () => !!firstTask && document.activeElement === firstTask);
  if (!shortcut().title.includes(firstTask.dataset.nextId!))
    throw Error("Shortcut hint differs from the first available task");
  input.focus();
  shortcut().click();
  await wait("same result card", () => document.activeElement === firstTask && firstTask.isConnected);
  if (input.value !== draft || (await read()).agent.messages.length !== 2)
    throw Error("Repeating the shortcut added a receipt or dropped the current draft");
  if (document.querySelectorAll(".investigations").length !== 1 ||
      document.querySelector(".investigationJump") || list().outerHTML.includes(background))
    throw Error("Results included unrelated or pending work");
  for (const id of [first, second]) {
    const link = button('.investigationResults .investigationResult[data-result-id="' + id + '"]');
    if (!link?.innerText.includes("查證完成") || !link.innerText.includes("待人工覆核") ||
        !link.innerText.includes("你發起") || !link.closest('[data-requested="true"]'))
      throw Error("Missing completed review for " + id);
    link.click();
    await wait("focus " + id, () => !!document.activeElement?.matches(row(id) + ".reviewPanel textarea"));
    button(row(id) + ".returnInvestigation").click();
    await wait("return " + id, () => document.activeElement === link);
    if (input.value !== draft || !input.isConnected) throw Error("Lost question while visiting " + id);
  }

  button(".investigations .clearResults").click();
  await wait("clear", () => !list() && !shortcut());
  // Cross two normal 400 ms board refreshes to catch re-enrollment after clearing.
  await new Promise(resolve => setTimeout(resolve, 1000));
  checkResultBadge(0,0);
  const after = await read();
  if (list() || shortcut() || input.value !== draft || after.agent.messages.length !== 2 ||
      !after.agent.messages[1].investigations || after.agent.messages[1].question !== "調查結果" ||
      JSON.stringify(after.cases) !== JSON.stringify(before.cases) || after.model.generation !== 3 ||
      after.model.question || after.model.queued.length || after.pending.length)
    throw Error("Reading or clearing results restored a shortcut, changed work or lost the draft");
}
