import type {Board} from "./main";

type Wait = (predicate: () => boolean) => Promise<void>;
type Read = () => Promise<Board>;
const by = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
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
  if (sidebar().length !== 4 || by(extended) || !by(".dailyShortcut") ||
      !by(".workStrip button")?.innerText.includes("工作總覽") || !by(".findCase") ||
      !by(".askCase") || !by(".reviewPanel")) throw Error("Wrong default Ticket actions");
  nav("全部待辦");
  await wait(() => !!by(".queue .ticket") && !!by(".detail .compose"));
  if (by(".filters,.trackCase,.ocTicket") || !by(".queue .search") || !by(".detail .hero"))
    throw Error("Unexpected simple Ticket view");
  nav("監控事件");
  await wait(() => !!by(".queue header")?.innerText.includes("監控事件"));
  nav("值班對話");
  await wait(() => !!composer().getClientRects().length);
  const draft = "保留這個問題";
  enter(composer(),draft);
  await wait(() => composer().value === draft);
  await setDisplay(true,wait);
  if (!by(".moreTools") || !by(".scheduleToggle") || !by(".contextActions .trackCase") ||
      sidebar().length !== 10 || composer().value !== draft) throw Error("Advanced actions or draft missing");
  nav("全部待辦");
  await wait(() => !!by(".filters"));
  const team = by<HTMLSelectElement>('.filters select[aria-label="團隊"]')!;
  team.value = "交付";
  team.dispatchEvent(new Event("change",{bubbles:true}));
  await wait(() => !by(".queue .ticket"));
  await setDisplay(false,wait);
  nav("全部待辦");
  await wait(() => !!by(".queue .ticket"));
  nav("值班對話");
  await wait(() => !!composer().getClientRects().length);
  if (by(extended) || composer().value !== draft) throw Error("Could not return to simple view without losing input");
  if (!restart) await setDisplay(true,wait);
  const after = await read();
  if (after.config.advanced_ui === restart || after.config.auto !== initial.config.auto ||
      after.config.native !== initial.config.native || after.model.generation !== initial.model.generation ||
      after.model.question || after.pending.length || JSON.stringify(after.agent) !== JSON.stringify(initial.agent))
    throw Error("Display mode mutated work");
}
