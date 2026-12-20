import type {Board} from "./main";

// Measure changes to the selected top-level page, not jumps within the chat.
export function watchShift() {
  const nav = document.querySelector<HTMLElement>("nav.sidebar")!;
  const page = () => nav.querySelector(":scope > button.active");
  let selected = page(), switches = 0;
  if (!selected?.textContent?.includes("值班對話")) throw Error("Shift did not start in chat");
  const observer = new MutationObserver(() => {
    const next = page();
    if (next !== selected) switches++;
    selected = next;
  });
  observer.observe(nav, {subtree:true, attributes:true, attributeFilter:["class"]});

  return async (b:Board, overview:Element, daily:number, wait:(test:()=>boolean) => Promise<void>) => {
    const toggle = document.querySelector<HTMLButtonElement>(".nextSummary .toggleTasks")!;
    if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
    await wait(() => toggle.getAttribute("aria-expanded") === "true");
    observer.disconnect();
    if (switches) throw Error("Shift unexpectedly changed main page " + switches + " times");

    // All three source tickets remain open. The mixed update needs a recheck,
    // the other tickets still need review even if the incident was marked read.
    const expected = Object.values(b.cases).filter(c => !c.alert)
      .map(c => [c.id, c.changed ? "retry" : "review"]).sort();
    const check = (label:string, rows:HTMLElement[]) => {
      const actual = rows.map(({dataset:d}) => [d.task ?? d.topic, d.kind ?? d.targetKind]).sort();
      if (rows.some(row => !row.getClientRects().length) || JSON.stringify(actual) !== JSON.stringify(expected))
        throw Error(label + " expected " + JSON.stringify(expected) + " got " + JSON.stringify(actual));
    };
    check("Task bar", Array.from(document.querySelectorAll(".taskRows [data-task]")));
    check("Original overview", Array.from(overview.querySelectorAll("button[data-topic]")));
    check("Daily summary", Array.from(document.querySelectorAll(
      '.msg[data-line="agent-' + daily + '"] .workOverview button[data-topic]')));
  };
}
