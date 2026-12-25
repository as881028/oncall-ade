import type {Board} from "./main";
import {revealShiftHistory} from "./testDisplayMode";

type Wait = (check: () => boolean) => Promise<void>;
const shown = (el: Element | null) => !!el?.getClientRects().length;
const picker = () => document.querySelector<HTMLElement>(".shiftPicker");
const rows = () => [...document.querySelectorAll<HTMLButtonElement>(".shiftPicker button[data-shift-id]")].filter(shown);

// Selecting an already-investigated Ticket asks the host for one live chat
// reference. Its detail button should find the existing answer, not ask again.
export async function pickInvestigated(id: string, wait: Wait) {
  const ticket = () => rows().find(row => row.dataset.shiftId === id);
  await wait(() => !!ticket() && !ticket()!.disabled);
  const item = ticket()!;
  item.focus();
  if (document.activeElement !== item) throw Error("Cannot focus Ticket " + id);
  item.click();
  const answer = '.messages .shiftAnswer[data-case-id="' + id + '"]';
  const details = () => document.querySelector<HTMLButtonElement>(answer + " .shiftDetails");
  await wait(() => !shown(picker()) && shown(details()) &&
    shown(document.querySelector('.routing[data-scope="' + id + '"]')));
  const q = "幫我看一下 " + id + "，我接下來要做什麼？";
  if (!document.querySelector<HTMLElement>(".messages")?.innerText.includes(q))
    throw Error("Missing visible scoped question " + id);
  return details()!;
}

export async function testShiftHome(
  initial: Board, wait: Wait, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const groups = () => [...document.querySelectorAll<HTMLButtonElement>("[data-shift-group]")];
  const toggle = async (name: string, expand: boolean) => {
    const button = groups().find(g => g.dataset.shiftGroup === name);
    if (!button || button.disabled || !shown(button)) throw Error("Missing group " + name);
    button.click();
    await wait(() => button.getAttribute("aria-expanded") === String(expand) && shown(picker()) === expand);
    const active = groups().filter(g => g.getAttribute("aria-expanded") === "true");
    if (active.length !== Number(expand)) throw Error("More than one picker open");
  };
  const expectRows = (...expected: string[]) => {
    const ids = rows().map(row => row.dataset.shiftId);
    if (ids.sort().join() !== expected.sort().join()) throw Error("Unexpected picker rows " + ids.join());
    for (const row of rows()) {
      const id = row.dataset.shiftId!;
      if (!row.innerText.includes(id) || !row.innerText.includes(initial.cases[id].title) ||
          row.disabled || row.tabIndex < 0 || row.querySelector(".shiftAction,.shiftSystem,.reviewPanel"))
        throw Error("Missing compact keyboard-accessible Ticket " + id);
    }
    if (/OPS-105|原始監控證據|已覆核的回覆草稿|已登記的回覆草稿|未送出的覆核筆記/.test(picker()?.innerText ?? ""))
      throw Error("Picker exposed a reassigned Ticket, raw evidence or draft");
  };
  const composer = document.querySelector<HTMLInputElement>(".composer input")!;
  await wait(() => shown(document.querySelector(".messages .shiftGreeting")) && shown(composer));
  const message = '.messages [data-case="OPS-101"][data-current]';
  if (shown(document.querySelector(message)) || !shown(document.querySelector(".showShiftHistory")))
    throw Error("Initial conversation should fold prior results with an option to reopen them");
  const headings = groups();
  const describe = (el: HTMLButtonElement) => [el.innerText, el.title, el.getAttribute("aria-label")].join(" ");
  const names = ["待我處理", "AI 調查中", "等待回覆", "已完成"];
  if (initial.config.advanced_ui || shown(picker()) ||
      headings.map(el => el.dataset.shiftGroup).join() !== "mine,ai,waiting,done" ||
      headings.some((el,i) => !shown(el) || !describe(el).includes(names[i]) ||
        !el.innerText.includes(String([4,0,1,1][i])) || el.getAttribute("aria-expanded") !== "false"))
    throw Error("Expected four compact counters above the conversation");
  if (!describe(headings[0]).includes("嚴重告警 1") || !document.querySelector(".shiftGreeting")?.textContent?.includes("KUMA-2"))
    throw Error("Collapsed picker hid the critical incident");
  expectRows();

  const draft = "一般對話未送出的問題";
  enterText(composer,draft);
  await wait(() => composer.value === draft);
  const mine = ["OPS-101", "OPS-102", "KUMA-1", "KUMA-2"];
  await toggle("mine",true);
  expectRows(...mine);
  if (rows()[0].dataset.shiftId !== "KUMA-2" || !rows()[0].hasAttribute("data-urgent"))
    throw Error("Urgent monitor did not lead");
  await toggle("waiting",true);
  expectRows("OPS-103");
  await toggle("done",true);
  expectRows("OPS-104");
  await toggle("done",false);
  expectRows();
  if (composer.value !== draft || (await read()).agent.messages.length)
    throw Error("Browsing counters sent a question or changed the draft");
  const id = "OPS-101";
  const stale = await window.__TAURI__.core.invoke("action", {
    op:"ask_shift", id, value:String(initial.cases[id].opened - 1),
  }).then(() => true, () => false);
  if (stale || (await read()).agent.messages.length) throw Error("Stale picker row was accepted");

  await toggle("mine",true);
  const details = await pickInvestigated(id, wait);
  if (composer.value || shown(document.querySelector(".shiftGreeting")))
    throw Error("The picked case inherited a general draft or left the greeting open");
  await revealShiftHistory(wait);
  const preview = document.querySelector<HTMLElement>(message + " .shiftEntry");
  if (!shown(preview) || document.querySelector(message + " .reviewPanel") ||
      !preview?.closest(".shiftSentence")?.textContent?.includes(id) || document.querySelector(".shiftPane"))
    throw Error("The automatic result should be one conversational link before opening");
  const line = preview.closest<HTMLElement>("[data-line]")!.dataset.line;
  preview.click();
  await wait(() => shown(document.querySelector(".shiftPane")));
  const pane = document.querySelector<HTMLElement>(".shiftPane")!;
  if (document.querySelectorAll('[data-line="' + line + '"]').length !== 1 || !pane.querySelector('[data-line="' + line + '"]'))
    throw Error("A result must have just one destination in the open detail pane");
  const column = document.querySelector<HTMLElement>(".messages")!;
  if (pane.getBoundingClientRect().left < column.getBoundingClientRect().right - 1)
    throw Error("Details covered the conversation");
  pane.querySelector<HTMLButtonElement>('[aria-label="放大詳情"]')!.click();
  await wait(() => pane.hasAttribute("data-wide"));
  pane.querySelector<HTMLButtonElement>('[aria-label="關閉詳情"]')!.click();
  await wait(() => !document.querySelector(".shiftPane"));
  const note = "未送出的覆核筆記";
  const editor = () => document.querySelector<HTMLTextAreaElement>(".shiftPane [data-current] .reviewPanel textarea");
  details.click();
  await wait(() => shown(editor()));
  if (!editor()!.closest(".msg")?.textContent?.includes("原始監控證據 OPS-101"))
    throw Error("Lost the original investigation behind the chat answer");
  enterText(editor()!,note);
  await wait(() => editor()?.value === note);
  await toggle("mine",true);
  expectRows(...mine);
  rows()[0].focus();
  rows()[0].dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
  await wait(() => !shown(picker()) && document.activeElement === headings[0]);
  if (editor()?.value !== note) throw Error("Opening the picker lost the review draft");
  document.querySelector<HTMLButtonElement>(".composer .leaveCase")!.click();
  await wait(() => composer.value === draft);
  const after = await read();
  const [reply] = after.agent.messages;
  if (after.agent.messages.length !== 1 || !reply.case_status || reply.topics.join() !== id ||
      reply.question !== "幫我看一下 OPS-101，我接下來要做什麼？" || reply.evidence.length)
    throw Error("Expected one live reference for the selected Ticket");
  if (JSON.stringify(after.cases) !== JSON.stringify(initial.cases) ||
      after.model.generation || after.model.question || after.model.queued.length || after.pending.length)
    throw Error("Picker started duplicate work or changed the underlying Ticket");
}
