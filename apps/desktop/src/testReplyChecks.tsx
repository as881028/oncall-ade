import {flushSync} from "react-dom";
import {createRoot} from "react-dom/client";
import type {Board} from "./main";
import {NextAction} from "./NextAction";
import {CaseStatusCard} from "./CaseStatusCard";
import {ReplyCommentButton} from "./ReplyComment";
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
    flushSync(() => root.render(<NextAction b={b} now={now} priority={taskPriority(b,now)}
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

    read.signal = {origin:"Jira", symptom:"build", owner:read.id};
    read.reply_comment = {registered:read.contact!.at, at:read.updated - 1,
      from:"previous", through:read.source_version!};
    const reason = (expected:boolean) => {
      render("",read.id);
      const row = example.querySelector<HTMLButtonElement>(".jumpTask")!;
      if (row.innerText.includes("其他人新增公開留言") !== expected ||
          row.title.includes("其他人新增公開留言") !== expected || read.update)
        throw Error("Read reply reason stale or missing: " + row.innerText);
    };
    reason(true);
    b.jira_error = "來源暫停";
    reason(false);
    b.jira_error = "";
    reason(true);
    read.source_version = "replacement";
    reason(false);

    // A comment time is evidence of activity, not permission to fetch text.
    b.unified = true;
    const card = (state:string, entry:"preview" | "source" | "none") => {
      flushSync(() => root.render(<CaseStatusCard b={b} id={read.id} now={now} schedule={[]}
        target={c => c.source_check ?? "case"} visit={unexpected} sources={unexpected} visible/>));
      const progress = example.querySelector<HTMLElement>(".replyProgress");
      if (progress?.dataset.replyState !== state ||
          !!example.querySelector(".viewReplyComment") !== (entry === "preview") ||
          progress.innerText.includes("原文請到 Jira 查看") !== (entry === "source") ||
          !!progress.querySelector("time") !== (state === "comment"))
        throw Error("Unexpected public comment guidance for " + state + ": " + example.innerText);
    };
    card("changed", "source");
    read.source_version = read.reply_comment.through;
    card("comment", "source");
    read.comment_epoch = 1;
    card("comment", "preview");
    b.jira_error = "來源暫停";
    card("gap", "none");
    b.jira_error = "";
    read.comment_epoch = undefined;
    read.reply_comment = undefined;
    read.contact!.next = now + 600;
    read.changed = false;
    card("waiting", "source");
    read.signal = undefined;
    card("waiting", "none");
  } finally {
    root.unmount();
    example.remove();
  }
}

// Hold reads until after dismissal or revocation, without changing the live
// workspace or the global Tauri bridge.
export async function testCommentReader(initial: Board, id:string, wait:(test:()=>boolean)=>Promise<void>) {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const item = structuredClone(initial.cases[id]);
  const at = item.updated;
  const pending: {resolve:(text:string)=>void; reject:(error:string)=>void}[] = [];
  const load = () => new Promise<string>((resolve,reject) => pending.push({resolve,reject}));
  const render = (epoch?:number, through="second") => {
    const reply_comment = {registered:at-1, at, from:"first", through};
    flushSync(() => root.render(<ReplyCommentButton
      item={{...item, reply_comment, comment_epoch:epoch}} load={load}/>));
  };
  const dialog = () => document.querySelector<HTMLDialogElement>("dialog.replyCommentDialog[open]");
  const open = () => flushSync(() => el.querySelector<HTMLButtonElement>("button")!.click());
  const closed = () => {
    if (dialog() || document.querySelector(".replyCommentBody")) throw Error("Revoked comment still visible");
  };
  try {
    render(1);
    open();
    flushSync(() => dialog()!.dispatchEvent(new Event("cancel", {cancelable:true})));
    closed();
    open();
    render(1);
    if (pending.length !== 2) throw Error("An ordinary poll initiated a new read");
    pending[1].resolve("current");
    await wait(() => dialog()?.querySelector(".replyCommentBody")?.textContent === "current");
    pending[0].resolve("dismissed");
    await new Promise(resolve => setTimeout(resolve, 40));
    if (dialog()?.querySelector(".replyCommentBody")?.textContent !== "current")
      throw Error("A dismissed read replaced the active preview");
    render(2);
    closed();
    open();
    render(3, "next");
    closed();
    pending[2].resolve("revoked");
    open();
    pending[3].reject("raw source detail");
    await wait(() => !!dialog()?.textContent?.includes("無法核對"));
    if (/raw source detail|revoked/.test(dialog()!.textContent!)) throw Error("Unsafe preview error");
    render();
    closed();
    if (el.querySelector("button")) throw Error("Offered a preview during a gap");
  } finally {
    root.unmount();
    el.remove();
  }
}
