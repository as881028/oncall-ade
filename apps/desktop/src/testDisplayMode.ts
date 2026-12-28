import type {Board} from "./main";

type Wait = (predicate: () => boolean) => Promise<void>;
type Read = () => Promise<Board>;
const by = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
// The detail pane folds the original. Chat still shows it directly.
export async function revealReply(wait:Wait, selector:string) {
  await wait(()=>!!by(selector+" [data-opencode-final-text]"));
  const button=by<HTMLButtonElement>(selector+' .draftToggle[aria-expanded="false"]');
  if (button) button.click();
  await wait(()=>!!by(selector+" [data-opencode-final-text]")?.checkVisibility());
}
// Reopening the existing conversation must not submit a Ticket question.
export async function revealShiftHistory(wait: Wait) {
  const show = by<HTMLButtonElement>(".showShiftHistory");
  if (show?.getClientRects().length) show.click();
  await wait(() => !!by(".messages")?.getClientRects().length && !by(".showShiftHistory")?.getClientRects().length);
}

function nav(name: string) {
  const item = [...document.querySelectorAll<HTMLButtonElement>(".sidebar > button")]
    .find(b => b.innerText.startsWith(name));
  if (!item || !item.getClientRects().length || item.disabled) throw Error("Missing navigation: " + name);
  item.click();
}

export async function setDisplay(advanced: boolean, wait: Wait) {
  nav("設定");
  await wait(() => !!by(".advancedUI"));
  const toggle = by<HTMLInputElement>(".advancedUI")!;
  if (toggle.checked !== advanced) toggle.click();
  await wait(() => !toggle.disabled && toggle.checked === advanced &&
    !!by(advanced ? '[data-display="advanced"]' : '[data-display="simple"]'));
  nav("值班對話");
  await wait(() => !!by(".composer input")?.getClientRects().length);
}

export async function testDisplayMode(initial: Board, wait: Wait, read: Read,
  enter: (input: HTMLInputElement, text: string) => void) {
  const composer = () => by<HTMLInputElement>(".composer input")!;
  const extended = ".moreTools,.scheduleToggle,.contextActions .checkStatus,.contextActions .trackCase";
  const sidebar = () => [...document.querySelectorAll<HTMLButtonElement>(".sidebar > button")];
  const restart = initial.config.advanced_ui;
  if (restart) {
    if (!by(".moreTools") || sidebar().length !== 10) throw Error("Display mode lost on restart");
    await setDisplay(false, wait);
  }
  await revealShiftHistory(wait);
  const ticket = by<HTMLButtonElement>('.messages [data-current][data-case="OPS-101"] .shiftEntry');
  if (!ticket?.getClientRects().length) throw Error("Ticket missing from chat");
  ticket.click();
  await wait(() => !!by(".reviewPanel")?.getClientRects().length);
  if (sidebar().length !== 4 || by(extended) || !by(".dailyShortcut") ||
      !by('[data-shift-group="mine"][aria-expanded="false"]') || !by(".findCase") ||
      !by(".askCase") || !by(".reviewPanel")) throw Error("Wrong default Ticket actions");
  const general = "一般問題", chat = "同一張單的聊天問題", detail = "詳情要查的問題";
  const field = () => by<HTMLInputElement>('.detail .compose input[aria-label="調查 OPS-101"]');
  const resume = () => by<HTMLButtonElement>('[data-resume="OPS-101"]');
  if (composer().value || resume()) throw Error("Chat draft persisted across restarts");
  enter(composer(),general);
  await wait(() => composer().value === general);
  by<HTMLButtonElement>('[data-case="OPS-101"] .askCase')!.click();
  await wait(() => !!by('.composer [data-scope="OPS-101"]') && composer().value === "");
  enter(composer(),chat);
  await wait(() => composer().value === chat);
  by<HTMLButtonElement>(".leaveCase")!.click();
  await wait(() => composer().value === general && !!resume());
  nav("全部待辦");
  const row = (id: string) => [...document.querySelectorAll<HTMLButtonElement>(".queue .ticket")]
    .find(el => el.innerText.includes(id));
  await wait(() => !!row("OPS-101") && !!row("OPS-102"));
  row("OPS-101")!.click();
  await wait(() => !!field());
  if (field()!.value) throw Error("Detail draft leaked across editors or restarts");
  enter(field()!,detail);
  await wait(() => field()?.value === detail && !!row("OPS-101")?.innerText.includes("有追問草稿"));
  const other = () => by<HTMLInputElement>('.detail .compose input[aria-label="調查 OPS-102"]');
  row("OPS-102")!.click();
  await wait(() => !!other());
  if (other()!.value || row("OPS-102")?.innerText.includes("有追問草稿")) throw Error("Draft leaked to second Ticket");
  enter(other()!, "確認通知何時送達");
  await wait(() => !!row("OPS-102")?.innerText.includes("有追問草稿"));
  row("OPS-101")!.click();
  await wait(() => field()?.value === detail);
  if (by(".filters,.trackCase,.ocTicket") || !by(".queue .search") || !by(".detail .hero"))
    throw Error("Unexpected simple Ticket view");
  nav("監控事件");
  await wait(() => !!by(".queue header")?.innerText.includes("監控事件"));
  nav("值班對話");
  await wait(() => !!composer().getClientRects().length);
  if (composer().value !== general) throw Error("General question overwritten");
  resume()!.click();
  await wait(() => composer().value === chat);
  await setDisplay(true,wait);
  if (!by(".moreTools") || !by(".scheduleToggle") || !by(".contextActions .trackCase") ||
      sidebar().length !== 10 || composer().value !== chat) throw Error("Advanced actions or draft missing");
  for (const [i, text] of initial.notices.entries()) {
    nav("通知與來源");
    await wait(() => !!by(".activityItem"));
    const item = document.querySelectorAll<HTMLButtonElement>(".activityItem")[i];
    const time = new Date(initial.notice_times[i] * 1000).toLocaleString("zh-TW", {
      month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hour12:false,
    });
    if (item?.querySelector("strong")?.textContent !== text ||
        item.querySelector(":scope > small")?.textContent !== time)
      throw Error("Lost notice text, order or time at " + i);
    item.click();
    await wait(() => !!row(text.split(" ")[0])?.matches('[aria-current="true"]'));
  }
  if (initial.notices.length !== 6) throw Error("Incomplete tracking fixture");
  row("OPS-101")!.click();
  await wait(() => !!by(".filters") && field()?.value === detail);
  if (by('.filters select[aria-label="環境"]')) throw Error("Single-valued filter");
  const team = by<HTMLSelectElement>('.filters select[aria-label="團隊"]')!;
  team.value = "交付";
  team.dispatchEvent(new Event("change",{bubbles:true}));
  await wait(() => !row("OPS-101") && !!row("OPS-102") && other()?.value === "確認通知何時送達");
  const search = by<HTMLInputElement>(".queue input[type=search]")!;
  enter(search,"OPS-101");
  await wait(() => !by(".queue .ticket") && team.value === "交付");
  enter(search,"");
  await wait(() => !!row("OPS-102") && team.value === "交付");
  await setDisplay(false,wait);
  nav("全部待辦");
  await wait(() => !!by(".queue .ticket") && field()?.value === detail);
  nav("值班對話");
  await wait(() => !!composer().getClientRects().length);
  if (by(extended) || composer().value !== chat) throw Error("Could not return to simple view without losing input");
  if (!restart) await setDisplay(true,wait);
  const after = await read();
  if (after.config.advanced_ui === restart || after.config.auto !== initial.config.auto ||
      after.config.native !== initial.config.native || after.model.generation !== initial.model.generation ||
      after.model.question || after.pending.length || JSON.stringify(after.agent) !== JSON.stringify(initial.agent))
    throw Error("Display mode mutated work");
}
