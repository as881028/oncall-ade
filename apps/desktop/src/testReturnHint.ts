import type { Board } from "./main";

export async function testReturnHint(
  initial: Board, wait: (check: () => boolean) => Promise<void>, read: () => Promise<Board>,
  enterText: (input: HTMLInputElement, text: string) => void,
) {
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const priority = () => button(".returnHint .returnPriority");
  const reason = () => priority()?.querySelector(".priorityReason")?.textContent ?? "";
  const summary = () => button(".returnHint .returnSummary");
  const composer = document.querySelector<HTMLInputElement>(".composer input")!;
  const draft = "返回提示未送出草稿";
  const mixed = !!initial.cases["RT-101"];
  const count = mixed ? 5 : 2;
  const target = (id: string) => button(`.briefJump[data-target="${id}"]`);
  await wait(() => !!summary() && !!document.querySelector(".returnHint")?.textContent?.includes("未讀 " + count + " 筆"));
  enterText(composer, draft);
  await wait(() => !!button('.composer button[aria-label="送出追問"]:enabled'));
  if (mixed) {
    // The highest-severity task is already read. Among unread tasks the linked
    // retry outranks both its older owner and the most recent assignment.
    if (initial.cases["RT-101"].prompt?.kind !== "retry" || initial.cases["RT-100"].prompt?.kind !== "start")
      throw Error("Unexpected linked ticket prompts on startup");
    const chosen = () => priority()?.dataset.target === "RT-101" && priority()?.dataset.owner === "RT-100";
    await wait(chosen);
    const text = priority()!.textContent ?? "";
    if (!["RT-101", "需重新查證", "內容更新"].every(label => text.includes(label)) ||
        !reason().includes("同級優先重查") || document.querySelectorAll(".returnPriority").length !== 1)
      throw Error("Missing the selected ticket, unread change, current action or priority reason");
    button('.toggleTasks[aria-expanded="false"]')?.click();
    const defer = () => button('.taskRow[data-task="RT-101"] .deferTask');
    await wait(() => !!defer());
    defer()!.click();
    await wait(() => priority()?.dataset.target === "RT-100" && !!defer());
    if (!reason().includes("嚴重") || !priority()!.textContent?.includes("待查證"))
      throw Error("Deferring the linked retry left a stale action or priority reason");
    defer()!.click();
    await wait(chosen);
    if (!reason().includes("同級優先重查")) throw Error("Resuming did not restore the retry priority");
    priority()!.click();
    await wait(() => !document.querySelector(".returnHint, .changePanel") &&
      !!button('.ackViewedCase[data-case="RT-101"]:enabled') &&
      !!document.activeElement?.matches('.msg[data-current][data-case="RT-101"] .recheckCase'));
    if (composer.value !== draft || (await read()).cases["RT-101"].update?.seq !== initial.cases["RT-101"].update?.seq)
      throw Error("Opening the priority ticket changed its unread version or the draft");
    button(".backToBrief")!.click();
    await wait(() => !!target("RT-101") && document.activeElement === target("RT-101"));
    const group = target("RT-101")!.closest(".briefGroup");
    if (!group?.contains(target("RT-100")) || group.querySelectorAll(".briefJump").length !== 2)
      throw Error("Returning lost the selected incident or its owner");
  } else {
    if (priority()) throw Error("A deferred, closed or already-read case was recommended");
    summary()!.click();
    await wait(() => !!target("RT-103") && !!target("RT-104"));
  }
  if (document.querySelectorAll(".briefJump").length !== count || target("RT-105"))
    throw Error("Return navigation hid unread cases or included a read ticket");
  document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}));
  await wait(() => !document.querySelector(".changePanel, .returnHint"));
  const after = await read();
  if (composer.value !== draft || JSON.stringify(initial.cases) !== JSON.stringify(after.cases) ||
      JSON.stringify(initial.agent) !== JSON.stringify(after.agent) || after.model.generation || after.pending.length)
    throw Error("Return navigation changed the draft, cases, conversation or dispatch state");
}
