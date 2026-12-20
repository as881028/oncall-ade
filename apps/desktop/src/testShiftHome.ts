import type {Board} from "./main";

export async function testShiftHome(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement | HTMLTextAreaElement, text: string) => void,
) {
  const shown = (el: Element | null) => !!el?.getClientRects().length;
  const home = () => document.querySelector<HTMLElement>(".shiftHome");
  const groups = () => [...document.querySelectorAll<HTMLButtonElement>(".shiftHome [data-shift-group]")];
  const cards = () => [...document.querySelectorAll<HTMLButtonElement>(".shiftHome button[data-shift-id]")].filter(shown);
  const ids = () => cards().map(card => card.dataset.shiftId);
  const toggle = async (name: string, expand: boolean) => {
    const button = groups().find(g => g.dataset.shiftGroup === name);
    if (!button || button.disabled || !shown(button)) throw Error("Missing group " + name);
    button.click();
    await wait(() => button.getAttribute("aria-expanded") === String(expand));
  };
  const expectCards = (...expected: string[]) => {
    const idsNow = ids();
    if (idsNow.slice().sort().join() !== expected.sort().join())
      throw Error("Unexpected home cards " + idsNow.join());
    for (const card of cards()) {
      const id = card.dataset.shiftId!;
      const title = card.querySelector(".shiftTitle")?.textContent;
      if (!title?.includes(id) || !title.includes(initial.cases[id].title))
        throw Error("Lost Ticket number or source title " + id);
      for (const selector of [".shiftTitle", ".shiftAction", ".shiftSystem"]) {
        const row = card.querySelector(selector);
        if (!shown(row) || !row?.textContent?.trim()) throw Error("Missing " + selector + " on " + id);
      }
      if (card.disabled || card.tabIndex < 0 || !card.innerText.includes("你要做") || !card.innerText.includes("系統已做"))
        throw Error("Missing keyboard access or card labels on " + id);
    }
    if (/OPS-105|原始監控證據|已覆核的回覆草稿|已登記的回覆草稿|未送出的覆核筆記/.test(home()!.innerText))
      throw Error("Home exposed a reassigned Ticket, raw evidence or draft");
  };
  await wait(() => shown(home()));
  const headings = groups();
  if (initial.config.advanced_ui || headings.map(el => el.dataset.shiftGroup).join() !== "mine,ai,waiting,done" ||
      headings.some((el,i) => !el.innerText.includes(["待我處理", "AI 調查中", "等待回覆", "已完成"][i]) ||
        el.getAttribute("aria-expanded") !== String(i === 0)))
    throw Error("Expected exactly four groups with only my actions expanded");
  const mine = ["OPS-101", "OPS-102", "KUMA-1", "KUMA-2"];
  expectCards(...mine);
  if (ids()[0] !== "KUMA-2") throw Error("Urgent monitor did not lead");
  const message = '.messages [data-case="OPS-101"][data-current]';
  if (!document.querySelector(message + " .shiftEntry") || document.querySelector(message + " .reviewPanel"))
    throw Error("An unopened automatic result rendered its full review");

  await toggle("mine", false);
  expectCards();
  if (!headings[0].innerText.includes("嚴重告警 1")) throw Error("Folding hid a critical incident");
  await toggle("waiting", true);
  expectCards("OPS-103");
  await toggle("waiting", false);
  await toggle("done", true);
  expectCards("OPS-104");
  await toggle("done", false);
  await toggle("mine", true);
  await toggle("waiting", true);
  expectCards(...mine, "OPS-103");

  const note = "未送出的覆核筆記";
  const editor = () => document.querySelector<HTMLTextAreaElement>(
    '.msg[data-current][data-case="OPS-101"] .reviewPanel textarea');
  async function inspect() {
    const ticket = cards().find(card => card.dataset.shiftId === "OPS-101")!;
    ticket.focus();
    if (document.activeElement !== ticket) throw Error("Cannot focus a Ticket on the home screen");
    ticket.click();
    await wait(() => !shown(home()) && shown(editor()));
    if (!editor()!.closest(".msg")?.textContent?.includes("原始監控證據 OPS-101"))
      throw Error("Lost the investigation behind the summary");
  }
  await inspect();
  enterText(editor()!, note);
  await wait(() => editor()?.value === note);
  const back = document.querySelector<HTMLButtonElement>(".workStrip .shiftHomeButton");
  if (!back || !shown(back)) throw Error("Missing return to home");
  back.click();
  await wait(() => shown(home()));
  expectCards(...mine, "OPS-103");
  if (document.activeElement !== cards().find(card => card.dataset.shiftId === "OPS-101"))
    throw Error("Lost the original card on return");
  await inspect();
  if (editor()!.value !== note) throw Error("Lost review draft on returning to the same Ticket");
  const after = await read();
  if (JSON.stringify(after.cases) !== JSON.stringify(initial.cases) ||
      after.model.generation || after.model.question || after.model.queued.length || after.pending.length)
    throw Error("Navigation started work or changed the underlying Ticket");
}
