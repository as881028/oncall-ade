import type {Board} from "./main";

const comment = "其他人新增公開留言";

// Compare reading the same revision via the ticket with reading it in the
// answer. Include closing the preview and returning to the original answer.
export async function checkCommentViews(id:string, answer:Element, draft:string, read:()=>Promise<Board>,
  wait:(test:()=>boolean)=>Promise<void>, done:(test:()=>Promise<boolean>)=>Promise<void>) {
  const expected = "送出付款後畫面仍停在轉圈。\n畫面顯示 <b>結帳重試</b>。";
  const feed = document.querySelector<HTMLElement>(".messages")!;
  const page = () => document.querySelector("nav.sidebar > button.active");
  const selected = page();
  const ticket = feed.querySelector('.msg[data-current][data-case="' + id + '"]')!;
  const status = feed.querySelector('.caseStatus[data-case="' + id + '"]')!;
  const link = answer.querySelector<HTMLButtonElement>('.topicLinks [data-topic="' + id + '"]');
  const live = answer.querySelector('.answerComment[data-comment-case="' + id + '"]');
  const dialog = () => document.querySelector<HTMLDialogElement>("dialog.replyCommentDialog[open]");
  const body = () => dialog()?.querySelector<HTMLElement>(".replyCommentBody");
  const checkBody = () => {
    const el = body();
    if (!el?.getClientRects().length || el.childElementCount || el.textContent !== expected ||
        !getComputedStyle(el).whiteSpace.startsWith("pre"))
      throw Error("Reply text must preserve line breaks and render markup literally");
  };
  const work = (b:Board) => JSON.stringify([
    b.model.generation, b.model.question, b.model.queued, b.pending, b.agent.messages,
    Object.values(b.cases).map(c => [c.id,c.update?.seq,c.prompt,c.contact,c.reply_comment,c.comment_epoch]),
  ]);
  const before = await read();
  const baseline = work(before);
  const original = before.agent.messages.find(m => "agent-" + m.number === answer.getAttribute("data-line"));
  const at = before.cases[id].reply_comment?.at;
  if (!original || original.sent?.cases?.length !== 1 || original.sent.cases[0] !== id ||
      before.model.answer_comments?.[original.number] !== id || !at || !live ||
      document.querySelectorAll(".answerComment").length !== 1 || live.closest(".proofList") ||
      !live.textContent?.includes("最新公開留言") || !live.textContent.includes("未納入原查證") ||
      live.querySelector("time")?.dateTime !== new Date(at * 1000).toISOString())
    throw Error("Latest comment was not distinguished from the original single-ticket evidence");
  if (!link || link.dataset.targetKind !== "retry" || !before.cases[id].comment_epoch ||
      !selected?.textContent?.includes("值班對話") || document.querySelectorAll(".viewReplyComment").length !== 3 ||
      document.body.textContent?.includes("結帳重試")) throw Error("Unexpected comment access before preview");
  const preview = async (container:Element, poll = false) => {
    const entry = container.querySelector<HTMLButtonElement>(".viewReplyComment");
    if (!entry?.getClientRects().length || entry.disabled) throw Error("Missing public comment entry " + container.className);
    entry.scrollIntoView({block:"center"});
    entry.focus({preventScroll:true});
    const top = feed.scrollTop;
    entry.click();
    await wait(() => !!body());
    checkBody();
    if (poll) {
      const at = (await read()).jira_at;
      await done(async () => (await read()).jira_at > at);
      checkBody();
    }
    dialog()!.querySelector<HTMLButtonElement>(".closeReplyComment")!.click();
    await wait(() => !dialog() && document.activeElement === entry);
    const after = await read();
    if (document.body.textContent?.includes("結帳重試") || JSON.stringify(after).includes("結帳重試") ||
        page() !== selected || Math.abs(feed.scrollTop - top) > 1 ||
        document.querySelector<HTMLInputElement>(".composer input")?.value !== draft || work(after) !== baseline)
      throw Error("Closing a public comment retained text or changed work, draft or location");
  };
  let clicks = 0;
  const count = () => {clicks++};
  document.addEventListener("click", count, true);
  try {
    link.scrollIntoView({block:"center"});
    link.focus({preventScroll:true});
    link.click();
    await wait(() => document.activeElement === ticket.querySelector(".recheckCase"));
    await preview(ticket, true);
    ticket.querySelector<HTMLButtonElement>(".backToList")!.click();
    await wait(() => document.activeElement === link);
    const viaTicket = clicks;
    await preview(live);
    const direct = clicks - viaTicket;
    if (viaTicket !== 4 || direct !== 2)
      throw Error(`Unexpected comment round trip clicks via ticket ${viaTicket}, direct ${direct}`);
  } finally {
    document.removeEventListener("click", count, true);
  }
  await preview(status);
}

// Check every visible copy after the next successful poll, including the
// unrelated rows in the expanded task bar and the linked incident owner.
export function checkReplyComment(id:string, today:boolean) {
  const locations = [
    [".taskRow .jumpTask > span", "data-task"],
    [".firstTask [data-priority-id]", "data-priority-id"],
    [".msg[data-current] .reviewBlock", "data-case"],
    ['.workOverview[data-query="reply_tasks"] [data-topic]', "data-topic"],
  ];
  if (today) locations.push([".dailyReply", "data-reply-id"]);
  for (const [selector, attr] of locations) {
    const matches = Array.from(document.querySelectorAll<HTMLElement>(selector))
      .filter(el => el.getClientRects().length && el.innerText.includes(comment));
    if (matches.length !== 1 || matches[0].closest("[" + attr + "]")?.getAttribute(attr) !== id)
      throw Error("Expected only " + id + " to show the public comment in " + selector);
  }
}

// Compare recognizing the same ticket in the collapsed bar with opening
// each list to check its ID. Count navigation to the recheck separately.
export function watchReplyCheck(id:string) {
  let sources = 0, replies = 0, jumps = 0;
  const count = (e:MouseEvent) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest(".nextSummary .sourceChecksToggle")) sources++;
    if (e.target.closest(".nextSummary .replyTasksShortcut")) replies++;
    if (e.target.closest(".taskRow .jumpTask")) jumps++;
  };
  document.addEventListener("click", count, true);
  const label = "回覆後待補查";
  return {
    absent() {
      if (document.body.innerText.includes(comment) || document.querySelector(".viewReplyComment, .answerComment"))
        throw Error("Unverified public comment during wait or outage");
      if (document.querySelector(".nextAction")?.textContent?.includes(label) ||
          document.querySelector(".firstTask")?.textContent?.includes(label))
        throw Error("Premature reply recheck while waiting or disconnected");
    },
    direct() {
      const row = document.querySelector<HTMLButtonElement>(".taskRow .jumpTask");
      const first = document.querySelector<HTMLButtonElement>(".firstTaskJump");
      if (sources || replies || jumps || document.querySelector('.sourceChecks, .workOverview[data-query="reply_tasks"]') ||
          document.querySelector(".toggleTasks")?.getAttribute("aria-expanded") !== "false" ||
          !row?.getClientRects().length || row.querySelector("b")?.innerText !== id ||
          row.querySelector("strong")?.innerText !== label || first?.dataset.firstId !== id ||
          first.querySelector(":scope > b")?.textContent !== label ||
          !row.querySelector("span")?.innerText.includes(comment) || !first.innerText.includes(comment))
        throw Error("Expected the collapsed task and live priority to identify the same reply recheck before opening either list");
      row.focus();
      row.click();
      if (jumps !== 1 || sources || replies) throw Error("Expected one direct jump without opening a list");
    },
    finish() {
      document.removeEventListener("click", count, true);
      if (sources !== 1 || replies !== 1 || jumps !== 1)
        throw Error(`Unexpected recheck clicks: sources=${sources}, replies=${replies}, jumps=${jumps}`);
    },
  };
}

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
