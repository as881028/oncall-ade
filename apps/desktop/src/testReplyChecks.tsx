import {flushSync} from "react-dom";
import {createRoot} from "react-dom/client";
import type {Board} from "./main";
import {NextAction} from "./NextAction";
import {overviewCounts, taskPriority} from "./workOverview";

// Replay changes to the same mounted bar without advancing the host clock.
export function testReplyChecks(initial: Board, ids: string[]) {
  const b = structuredClone(initial);
  const [urgent, read, other] = ids.map(id => b.cases[id]);
  b.cases = Object.fromEntries([urgent, read, other].map(c => [c.id,c]));
  urgent.severity = 5;
  urgent.contact = undefined;
  const now = Math.floor(Date.now()/1000);
  const example = document.createElement("div");
  example.className = "chat";
  example.style.cssText = "position:fixed;left:-2000px;top:0;width:560px";
  document.body.append(example);
  const root = createRoot(example);
  const unexpected = () => {throw Error("Unexpected action while refreshing the task bar")};
  const render = (summary:string, first = urgent.id) => {
    const count = overviewCounts(b,now).counts.reply_tasks;
    flushSync(() => root.render(<NextAction b={b} priority={taskPriority(b,now)}
      jump={unexpected} act={unexpected} sources={unexpected} summary="" toggleReturns={unexpected}
      replyTasks={count ? {count, sending:false, open:unexpected} : undefined}/>));
    const actual = example.querySelector(".replyCheckSummary")?.textContent ?? "";
    if (actual !== summary || example.querySelector(".jumpTask b")?.textContent !== first ||
        (first === urgent.id && example.querySelector(".jumpTask strong")?.textContent === "回覆後待補查"))
      throw Error("Unexpected reply recheck summary or priority " + example.innerText);
  };
  try {
    read.source_check = "retry";
    const single = "回覆後待補查 · " + read.id;
    render(single);
    const toggle = example.querySelector<HTMLButtonElement>(".toggleTasks")!;
    toggle.focus();
    other.source_check = "retry";
    render("回覆後待辦中有 2 件待補查");
    b.jira_error = "來源暫停";
    render("");
    b.jira_error = "";
    other.assignee = "other";
    render(single);
    read.prompt!.until = now + 600;
    render("");
    read.prompt!.until = 0;
    read.source_check = undefined;
    render("");
    read.source_check = "retry";
    render(single);
    if (document.activeElement !== toggle) throw Error("Reply update moved keyboard focus");
    urgent.assignee = "other";
    render("",read.id);
    if (example.querySelector(".jumpTask strong")?.textContent !== "回覆後待補查" ||
        example.innerText.includes(urgent.id) || example.innerText.includes(other.id))
      throw Error("Unexpected labels after reassignment");
  } finally {
    root.unmount();
    example.remove();
  }
}
