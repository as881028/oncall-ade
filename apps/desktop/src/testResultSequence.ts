import type {Board} from "./main";
import {checkResultBadge} from "./testInvestigations";

export async function testResultSequence(
  initial: Board, until: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
  done: (check: () => Promise<boolean>) => Promise<void>,
) {
  const baseline = initial.config.scenario.endsWith("-baseline");
  const requested = ["RES-101", "RES-102", "RES-103"];
  // Same severity but earlier opening makes 102 first. Newest result 103 is less urgent.
  const order = ["RES-102", "RES-101", "RES-103"];
  const unrelated = "URG-901", draft = "保留這批結果的未送出問題";
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const row = (id: string) => `.msg[data-current][data-case="${id}"] `;
  const link = (id: string) => button(`.investigationResults .investigationResult[data-result-id="${id}"]`);
  const note = (id: string) => document.querySelector<HTMLTextAreaElement>(row(id) + ".reviewPanel label textarea");
  const wait = async (step: string, check: () => boolean) => {
    try { await until(check); }
    catch { throw Error("Result sequence timeout at " + step); }
  };
  const submit = async (command: string) => {
    enterText(input, command);
    await wait(command, () => input.value === command && !!button(".composer button.primary:enabled"));
    button(".composer button.primary")!.click();
    await wait("receipt " + command, () => !input.value);
  };
  for (const [index, id] of requested.entries()) {
    await submit("重查 " + id);
    await done(async () => {
      const b = await read(), s = b.cases[id].sessions.standard;
      if (!s || s.state === "running") return false;
      if (s.state !== "done" || s.generation !== index + 1 || s.turns.length !== 1 ||
          b.model.generation !== s.generation || b.cases[unrelated].prompt?.kind !== "start")
        throw Error("Unexpected dispatch or missing unrelated task at " + id);
      return true;
    });
    await wait("ready " + id, () => !!note(id));
    checkResultBadge(index + 1, index + 1);
  }
  await submit("調查待辦");
  const rows = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".investigationResults .investigationResult"));
  await wait("list", () => rows().length === requested.length);
  if (rows().some((el, i) => el.dataset.resultId !== requested.at(-1 - i) || !el.innerText.includes("待人工覆核")) ||
      document.querySelector(".investigationJump") || document.querySelector(".investigationResults")!.outerHTML.includes(unrelated))
    throw Error("Expected only the three completed requests, newest first");
  const checkTasks = (remaining: string[], draftId?: string) => {
    checkResultBadge(requested.length, remaining.length);
    const queue = document.querySelector<HTMLElement>(".investigationResults .resultTasks")!;
    const tasks = Array.from(queue.querySelectorAll<HTMLButtonElement>("[data-next-id]"));
    if (tasks.length !== remaining.length || button(".firstResultTask")?.dataset.nextId !== remaining[0] ||
        tasks.some((el, i) => el.dataset.nextId !== remaining[i] ||
          !el.innerText.includes(remaining[i] === draftId ? "核對轉回草稿" : "待人工覆核")))
      throw Error("Incorrect remaining reviews " + queue.innerText);
  };
  checkTasks(order);
  if (!button(".investigationResultsButton")?.title.includes(order[0]))
    throw Error("Header did not identify the first eligible result");
  if (!baseline) {
    const {testSharedResultBadge} = await import("./testSharedResultBadge");
    testSharedResultBadge(await read(), requested);
  }
  enterText(input, draft);
  await wait("composer draft", () => input.value === draft);

  const visit = async (id: string, previous?: string) => {
    const target = baseline ? link(id) : button(previous
      ? row(previous) + ".nextResultTask" : ".investigationResults .firstResultTask");
    if (!target?.getClientRects().length || target.disabled || !target.innerText.includes(id) ||
        (!baseline && target.dataset.nextId !== id))
      throw Error("Expected navigation to " + id + ", got " + target?.innerText);
    target.click();
    await wait("focus " + id, () => !!note(id) && document.activeElement === note(id));
    if (!button(row(id) + ".returnInvestigation") || !input.isConnected || input.value !== draft)
      throw Error("Lost return or general draft at " + id);
  };
  const back = async (id: string) => {
    button(row(id) + ".returnInvestigation")!.click();
    await wait("return " + id, () => !!link(id) && document.activeElement === link(id));
    if (!input.isConnected || input.value !== draft) throw Error("Lost general draft after return");
  };

  // Outside the measurement, traverse without confirming anything. An unfinished
  // review must survive navigation without following the user to the next ticket.
  if (!baseline) {
    const before = await read(), temporary = "這一張的暫存覆核筆記";
    await visit(order[0]);
    enterText(note(order[0])!, temporary);
    await wait("temporary note", () => note(order[0])?.value === temporary);
    for (let i = 1; i < order.length; i++) {
      await visit(order[i], order[i - 1]);
      if (note(order[i])!.value) throw Error("Note leaked to " + order[i]);
    }
    if (button(".nextResultTask")) throw Error("Looped back to visited work");
    checkTasks(order);
    await back(order[2]);
    await visit(order[0]);
    if (note(order[0])!.value !== temporary) throw Error("Lost temporary note");
    enterText(note(order[0])!, "");
    await back(order[0]);
    if (JSON.stringify((await read()).cases) !== JSON.stringify(before.cases))
      throw Error("Visiting a result changed a case");
  }

  // Count from the open results through the same final return, excluding typing.
  let clicks = 0;
  const count = () => { clicks++; };
  document.addEventListener("click", count, true);
  try {
    for (const [i, id] of order.entries()) {
      await visit(id, order[i - 1]);
      if (note(id)!.value) throw Error("Unexpected initial note at " + id);
      enterText(note(id)!, "已核對排隊狀態 " + id);
      const confirm = row(id) + ".reviewPanel > button:enabled";
      await wait("review " + id, () => !!button(confirm));
      button(confirm)!.click();
      const record = row(id) + ".recordReply:enabled";
      await wait("record " + id, () => !!button(record));
      checkTasks(order.slice(i), id);
      button(record)!.click();
      await wait("follow up " + id, () => !!button(row(id) + ".extendReply") &&
        !!link(id)?.innerText.includes("等待更新"));
      const next = order[i + 1];
      checkTasks(order.slice(i + 1));
      if (!next && button(".nextResultTask")) throw Error("Offered completed or unrelated work");
      if (baseline || !next) await back(id);
    }
  } finally {
    document.removeEventListener("click", count, true);
  }
  return [clicks];
}
