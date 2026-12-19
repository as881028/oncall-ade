import type { Board } from "./main";

// Keep the same source row selected through a real source interruption.
// Determine the predecessor from the displayed order, not the fixture order.
export function linkedSequence(overview: Element, id: string, wait: (check: () => boolean) => Promise<void>) {
  const links = Array.from(overview.querySelectorAll<HTMLButtonElement>(".topicLinks [data-topic]"));
  const index = links.findIndex(link => link.dataset.topic === id);
  if (index === -1 || links.length < 2) throw Error("Missing linked overview and previous case");
  const prior = links[(index + links.length - 1) % links.length];
  const next = () => document.querySelector<HTMLButtonElement>(`.nextOverviewTask[data-next-id="${id}"]`);
  return {
    async start() {
      prior.click();
      await wait(() => !!document.querySelector(".overviewActions"));
    },
    async advance(label: string, target: Element) {
      const action = next();
      if (!action?.textContent?.includes(label) || !action.getClientRects().length)
        throw Error("Expected next task " + id + " " + label + ", got " + action?.textContent);
      action.click();
      await wait(() => document.activeElement === target);
      const card = target.closest(".recoveryTicket") ?? target.closest(".msg")!;
      const back = card.querySelector<HTMLButtonElement>(".overviewActions .backToList")!;
      back.click();
      await wait(() => document.activeElement === links[index]);
    },
    waiting() {
      if (next()) throw Error("Early follow-up offered as an active task");
    },
    gap() {
      if (!document.querySelector(".overviewActions .overviewGap") || document.querySelector(".nextOverviewTask"))
        throw Error("Stale task offered during source gap");
    },
  };
}

export async function testWorkSequence(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const baseline = initial.config.scenario.endsWith("-baseline");
  const priority = initial.config.scenario.startsWith("work-sequence-priority");
  const input = document.querySelector<HTMLInputElement>(".composer input")!;
  const draft = "保留在一般對話的問題";
  const link = (id: string) => document.querySelector<HTMLButtonElement>(priority
    ? `.firstTaskJump[data-first-id="${id}"]` : `.workOverview [data-topic="${id}"]`);
  const next = priority ? ".nextFirstTask" : ".nextOverviewTask";
  const previousList = priority ? ".backToFirstTask" : ".backToList";
  const current = (id: string) => `.msg[data-current][data-case="${id}"] `;
  const button = (id: string, selector: string) =>
    document.querySelector<HTMLButtonElement>(current(id) + selector);
  const note = (id: string) =>
    document.querySelector<HTMLTextAreaElement>(current(id) + ".reviewPanel label textarea");
  const checkCurrent = (id: string) => {
    if (priority && (!link(id) || document.querySelector(".nextFirstTask, .nextOverviewTask")))
      throw Error("Offered another task while " + id + " should still be first");
  };
  const visit = async (id: string, previous?: string) => {
    const action = previous ? button(previous, `${next}[data-next-id="${id}"]`) : link(id);
    if (!action || action.disabled || !action.getClientRects().length || !action.textContent?.includes(id))
      throw Error("Missing navigation to " + id);
    action.click();
    await wait(() => !!note(id) && document.activeElement === note(id));
    if (!button(id, previousList) || !input.isConnected || input.value !== draft)
      throw Error("Lost return or draft at " + id);
    checkCurrent(id);
  };
  const back = async (id: string) => {
    const anchor = link(id) ?? (priority && document.querySelector(".firstTask"));
    if (!anchor) throw Error("Missing return target for " + id);
    button(id, previousList)!.click();
    await wait(() => document.activeElement === anchor);
    if (!input.isConnected || input.value !== draft) throw Error("Lost question while returning from " + id);
  };

  let ids: string[];
  if (priority) {
    document.querySelector<HTMLButtonElement>(".moreTools")!.click();
    await wait(() => !!document.querySelector(".askFirstTask:enabled"));
    document.querySelector<HTMLButtonElement>(".askFirstTask")!.click();
    await wait(() => !!document.querySelector(".firstTaskJump"));
    // All three reviews have equal severity and are due now, oldest first.
    ids = Object.values(initial.cases).sort((a, b) => a.opened - b.opened).map(c => c.id);
  } else {
    document.querySelector<HTMLButtonElement>(".workStrip button")!.click();
    await wait(() => document.querySelectorAll(".workOverview [data-topic]").length === 3);
    ids = (await read()).agent.messages[0].topics;
  }
  enterText(input, draft);
  await wait(() => input.value === draft);

  // A separate navigation-only check outside the measured task.
  if (!baseline) {
    const before = await read();
    const temporary = "尚未確認的覆核筆記";
    await visit(ids[0]);
    enterText(note(ids[0])!, temporary);
    await wait(() => note(ids[0])?.value === temporary);
    if (priority) {
      await back(ids[0]);
    } else {
      await visit(ids[1], ids[0]);
      if (note(ids[1])!.value) throw Error("Review note leaked to another ticket");
      await back(ids[1]);
    }
    await visit(ids[0]);
    if (note(ids[0])!.value !== temporary) throw Error("Lost unsaved review note");
    enterText(note(ids[0])!, "");
    await back(ids[0]);
    if (JSON.stringify((await read()).cases) !== JSON.stringify(before.cases))
      throw Error("Visiting another item changed the workspace");
  }

  // Count clicks from the open overview or recommendation through the final
  // return. Text entry and opening the entry point are excluded.
  let clicks = 0;
  const count = () => { clicks++; };
  document.addEventListener("click", count, true);
  try {
    for (const [i, id] of ids.entries()) {
      await visit(id, baseline ? undefined : ids[i - 1]);
      if (note(id)!.value) throw Error("Unexpected review note at " + id);
      enterText(note(id)!, "確認建置已恢復 " + id);
      const confirm = () => button(id, ".reviewPanel > button:enabled");
      await wait(() => !!confirm());
      confirm()!.click();
      await wait(() => !!button(id, ".recordReply:enabled"));
      checkCurrent(id);
      button(id, ".recordReply")!.click();
      await wait(() => !!button(id, ".extendReply") &&
        (priority ? !link(id) : link(id)?.dataset.targetKind === "follow_up"));
      if (!button(id, previousList) || !input.isConnected || input.value !== draft)
        throw Error("Recording the reply moved away from " + id);
      const following = ids[i + 1];
      if (priority && following && (!link(following) || button(id, next)?.dataset.nextId !== following))
        throw Error("Next task should match the current recommendation " + following);
      if (!following && (document.querySelector(".nextOverviewTask, .nextFirstTask") ||
          (priority && !document.querySelector(".firstTaskEmpty"))))
        throw Error("No remaining work should be offered");
      if (baseline || !following) await back(id);
    }
  } finally {
    document.removeEventListener("click", count, true);
  }
  return clicks;
}
