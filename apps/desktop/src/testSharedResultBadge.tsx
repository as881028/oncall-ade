import React from "react";
import {flushSync} from "react-dom";
import {createRoot} from "react-dom/client";
import type {Board} from "./main";
import {investigations} from "./caseStatus";
import {initialView, updateView, investigationResults, resultTasks} from "./investigationResults";
import {taskPriority} from "./workOverview";
import {focusResults, InvestigationList, ResultShortcut} from "./CaseStatusCard";
import {checkResultBadge} from "./testInvestigations";

// Replay source and assignment changes in a separate WebView subtree.
// No writes or calls to the host, and no timing dependency on external polls.
export function testSharedResultBadge(snapshot: Board, ids: string[]) {
  const b = structuredClone(snapshot);
  const [a, t, u] = ids.map(id => b.cases[id]);
  const s = a.sessions.standard;
  b.unified = true;
  a.alert = true;
  a.signal = {owner:a.id, origin:"Uptime Kuma", symptom:"queue"};
  for (const c of [t,u]) {
    c.sessions = {};
    c.signal = {owner:a.id, origin:"Jira", symptom:"queue"};
  }
  const completed = s.turns.pop()!;
  s.state = "running";
  let view = updateView(b, initialView(b), investigations(b), true, a.id);
  const example = document.createElement("div");
  example.className = "chat";
  example.style.cssText = "position:fixed;left:-2000px;top:0;width:350px";
  document.body.append(example);
  const root = createRoot(example);
  const unexpected = () => {throw Error("Unexpected operation while replaying source states")};
  const render = (count: number, work: number | "gap") => {
    const now = Math.floor(Date.now()/1000);
    const rows = investigations(b);
    view = updateView(b,view,rows,false);
    const results = investigationResults(b,view,now);
    const queue = resultTasks(b,results,taskPriority(b,now),now);
    flushSync(() => root.render(<>
      <div className="chatTop">
        <ResultShortcut queue={queue} sending={false} open={unexpected}/>
      </div>
      <InvestigationList rows={rows} results={results} queue={queue} gap={queue.gap}
        sources={unexpected} visit={unexpected} clear={unexpected}/>
    </>));
    checkResultBadge(count, work, example);
    const shortcut = example.querySelector<HTMLButtonElement>(".investigationResultsButton");
    if (shortcut && (work === "gap" && ids.some(id => shortcut.title.includes(id)) ||
        shortcut.getAttribute("aria-label") !== "本視窗調查結果 " + count + " 份，" +
        (work === "gap" ? "來源待確認" : work ? "可處理 " + work + " 件" : "暫無待辦")))
      throw Error("Unexpected accessible label for the shared result");
  };
  try {
    render(0,0);
    a.closed = true;
    s.state = "done";
    s.turns.push(completed);
    render(1,2);
    b.jira_error = "合成來源中斷";
    render(1,"gap");
    const list = example.querySelector<HTMLElement>(".investigations")!;
    focusResults(list);
    if (document.activeElement !== list.querySelector(".statusGap"))
      throw Error("Gap shortcut missed source status");
    b.jira_error = "";
    render(1,2);
    u.prompt!.until = Math.floor(Date.now()/1000) + 3600;
    render(1,1);
    t.assignee = "other";
    render(1,0);
    focusResults(list);
    if (document.activeElement !== list.querySelector(".investigationResults"))
      throw Error("Idle shortcut missed result section");
    u.prompt!.until = 0;
    render(1,1);
    if (document.activeElement !== list.querySelector(".investigationResults"))
      throw Error("A reminder refresh stole focus");
    s.generation++;
    s.state = "running";
    a.closed = false;
    render(0,0);
    s.state = "done";
    render(0,0);
  } finally {
    root.unmount();
    example.remove();
  }
}
