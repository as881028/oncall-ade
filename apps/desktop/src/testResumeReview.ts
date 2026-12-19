import type { Board } from "./main";

export async function testResumeReview(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const original = "RV-102", first = "RV-101", second = "RV-100";
  const direct = initial.config.scenario === "resume-review";
  const question = document.querySelector<HTMLInputElement>(".composer input")!;
  const draft = "保留的一般提問";
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const task = (id: string) => '.taskRow[data-task="' + id + '"] .jumpTask';
  const scope = (id: string) => id === second
    ? '.msg[data-current][data-case="' + id + '"]' : '.recoveryTicket[data-ticket="' + id + '"]';
  const note = (id: string) => document.querySelector<HTMLTextAreaElement>(scope(id) + " .reviewPanel label textarea");
  const click = (selector: string) => {
    const action = button(selector);
    if (!action || action.disabled || !action.getClientRects().length) throw Error("Missing control " + selector);
    action.click();
  };
  const focused = async (id: string, expected: string) => {
    await wait(() => !!note(id) && document.activeElement === note(id));
    if (note(id)!.value !== expected || !question.isConnected || question.value !== draft)
      throw Error("Lost or crossed review notes or question at " + id);
  };
  const shortcuts = async (...ids: string[]) => {
    if (!direct) return;
    const expected = ids.sort().join();
    const links = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".resumeReview"));
    await wait(() => links().map(b => b.dataset.reviewId).sort().join() === expected);
    for (const b of links()) {
      if (!b.innerText.includes(b.dataset.reviewId!) || /覆核內容|保留的一般提問/.test(b.outerHTML))
        throw Error("Missing ticket number or private content in shortcut");
    }
  };
  const resume = async (id: string) => {
    if (direct) click('.resumeReview[data-review-id="' + id + '"]');
    else {
      click('.toggleTasks[aria-expanded="false"]');
      await wait(() => !!button(task(id)));
      click(task(id));
    }
  };

  if (initial.cases[first].review?.at) {
    await wait(() => !!note(original) && !!note(second));
    if (question.value || note(original)!.value || note(second)!.value || button(".resumeReview"))
      throw Error("Restart restored an unconfirmed review or unsent question");
    return 0;
  }
  enterText(question, draft);
  await wait(() => question.value === draft && !!button(task(original)));
  click(task(original));
  await focused(original, "");
  enterText(note(original)!, "   ");
  await shortcuts();
  const pending = "原案覆核內容尚未送出", approval = "第一張急件覆核內容已核對", latest = "第二張急件覆核內容待查";
  enterText(note(original)!, pending);
  await shortcuts(original);
  const interrupt = async (id: string, previous: string, text: string) => {
    await window.__TAURI__.core.invoke("action", {op:"resume_prompt", id,
      value:JSON.stringify(initial.cases[id].prompt)});
    await wait(() => !!button(task(id)));
    if (document.activeElement !== note(previous) || note(previous)?.value !== text)
      throw Error("A newly active ticket moved focus or changed " + previous);
    click(task(id));
    await focused(id, "");
  };
  await interrupt(first, original, pending);
  enterText(note(first)!, approval);
  await shortcuts(original, first);
  await interrupt(second, first, approval);
  enterText(note(second)!, latest);
  await shortcuts(original, first, second);
  // A collapsed editor in a recovery group must reopen the right sibling.
  note(original)!.closest("details")!.open = false;
  const before = await read();
  if (document.activeElement !== note(second) || !button('.toggleTasks[aria-expanded="false"]') ||
      button(task(original)) || !button(task(second)))
    throw Error("Expected the second urgent task and a collapsed task bar before measurement");

  let clicks = 0;
  const count = () => { clicks++; };
  document.addEventListener("click", count, true);
  try {
    await resume(original);
    await focused(original, pending);
  } finally {
    document.removeEventListener("click", count, true);
  }
  if (JSON.stringify((await read()).cases) !== JSON.stringify(before.cases) ||
      note(first)?.value !== approval || note(second)?.value !== latest)
    throw Error("Returning to the original review changed another case");

  enterText(note(original)!, "  ");
  await shortcuts(first, second);
  enterText(note(original)!, "");
  await resume(first);
  await focused(first, approval);
  click(scope(first) + " .reviewPanel > button:enabled");
  await wait(() => !!button(scope(first) + " .recordReply"));
  await shortcuts(second);
  if (direct) {
    enterText(document.querySelector<HTMLTextAreaElement>(scope(first) + " .proposal textarea")!, "轉回草稿另行編輯");
    enterText(document.querySelector<HTMLInputElement>(scope(first) + " .followupControls input")!, "25");
    await shortcuts(second);
    await resume(second);
    await focused(second, latest);
  }
  return clicks;
}
