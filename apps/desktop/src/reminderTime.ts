import type { Item } from "./main";
import type { Prompt } from "./NextAction";

export function reminderMinutes(text: string) {
  const input = text.normalize("NFKC").trim();
  if (!/^[0-9]{1,4}$/.test(input)) return;
  const minutes = Number(input);
  if (minutes >= 1 && minutes <= 1440) return minutes;
}

// Never replace the prompt captured on opening the form with a later poll.
// The native host repeats the comparison in its write transaction.
export function sameReminder(item: Item | undefined, shown: Prompt, now: number) {
  const live = item?.prompt;
  return !!(item && !item.closed && (item.alert || item.assignee === "demo") &&
    !item.observation.since && live && live.kind !== "follow_up" &&
    live.kind === shown.kind && live.severity === shown.severity &&
    live.revision === shown.revision && live.updated === shown.updated &&
    live.until === shown.until && (!live.until || live.until > now));
}

const shortTime = new Intl.DateTimeFormat("zh-TW", {hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
const fullTime = new Intl.DateTimeFormat("zh-TW", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function reminderTime(seconds: number, compact = false) {
  const date = new Date(seconds * 1000);
  return (compact && date.toDateString() === new Date().toDateString() ? shortTime : fullTime).format(date);
}
