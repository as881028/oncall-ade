import type {Board} from "./main";
import {pickInvestigated} from "./testShiftHome";

// The isolated --picker desk starts without any investigation and receives
// two assignments through MCP. Exercise both paths via the same menu row.
export async function testPickerOpenCode(
  wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
) {
  const id = "OPS-401", question = "幫我看一下 OPS-401，我接下來要做什麼？";
  const mine = () => document.querySelector<HTMLButtonElement>('[data-shift-group="mine"]')!;
  const row = () => document.querySelector<HTMLButtonElement>('.shiftPicker [data-shift-id="OPS-401"]:enabled');
  await wait(() => mine()?.getAttribute("aria-expanded") === "false" && mine().querySelector("b")?.textContent === "2");
  mine().click();
  await wait(() => !!row()?.getClientRects().length);
  const ready = await read();
  if (!ready.model.company || !ready.model.cloud_chat || ready.config.auto || ready.config.advanced_ui ||
      ready.assignments?.state !== "ready" || ready.assignments.count !== 2 ||
      ready.model.question || ready.agent.messages.length || Object.values(ready.cases).some(c => c.sessions.standard))
    throw Error("Expected two fresh company Tickets and no work on menu open");

  row()!.click();
  await wait(() => !document.querySelector(".shiftPicker") &&
    !!document.querySelector<HTMLElement>(".messages")?.innerText.includes(question));
  let done = await read();
  for (let n = 0; n < 300 && (done.model.question || !done.agent.messages.length); n++) {
    await new Promise(resolve => setTimeout(resolve,100));
    done = await read();
  }
  const session = done.cases[id].sessions.standard, answer = done.agent.messages[0];
  const evidence = id + " 監控 231ms";
  if (done.agent.messages.length !== 1 || answer.question !== question || answer.sent?.cases?.join() !== id ||
      answer.sent?.automatic || answer.case_status || !answer.text.includes(id + " 服務延遲") ||
      session?.state !== "done" || !session.agent_dispatch || session.turns.length !== 1 ||
      session.turns[0].chat_message !== answer.number || session.turns[0].answer !== answer.text ||
      !session.turns[0].evidence.some(line => line.includes(evidence)) ||
      session.model !== "fixture/analyst" || session.runtime !== "OpenCode · watcher" ||
      !["skill","desk_ticket","desk_monitor"].every(name => session.events.includes(name)))
    throw Error("Missing scoped picker investigation or evidence, " + done.model.status);
  const message = '.messages .msg[data-line="agent-' + answer.number + '"]';
  await wait(() => !!document.querySelector<HTMLElement>(message)?.innerText.includes(id + " 服務延遲") &&
    !!document.querySelector(message + " .proofList")?.textContent?.includes(evidence));

  mine().click();
  await pickInvestigated(id,wait);
  const again = await read();
  const last = again.agent.messages.at(-1);
  if (again.agent.messages.length !== 2 || !last?.case_status || last.question !== question ||
      last.topics.join() !== id || again.model.question || again.model.queued.length || again.pending.length ||
      again.cases[id].sessions.standard.turns.length !== 1 || again.cases["OPS-402"].sessions.standard)
    throw Error("Second pick must reuse the same Ticket without another dispatch");
}
