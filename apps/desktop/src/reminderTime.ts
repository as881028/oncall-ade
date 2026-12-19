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

// A Jira comment can change the source version without changing the review or deadline.
// Capture only the fields the host needs to compare, never the reply or its draft.
export type FollowupTime = {
  revision: number;
  expected: {at: number; next: number; updated: number; source_version: string};
};

export function followupTime(item: Item | undefined, now: number): FollowupTime | undefined {
  if (!item || item.assignee !== "demo" || item.alert || item.unlisted || item.changed || item.closed) return;
  const {contact, prompt, review, updated} = item;
  if (!review || contact?.next == null || prompt?.kind !== "follow_up" ||
      prompt.revision !== review.revision || prompt.updated !== updated || prompt.until !== contact.next ||
      (contact.next !== 0 && contact.next <= now)) return;
  return {revision: review.revision, expected: {
    at: contact.at, next: contact.next, updated, source_version: item.source_version ?? "",
  }};
}

export function sameFollowup(live: FollowupTime | undefined, shown: FollowupTime) {
  return !!live && live.revision === shown.revision &&
    live.expected.at === shown.expected.at && live.expected.next === shown.expected.next &&
    live.expected.updated === shown.expected.updated && live.expected.source_version === shown.expected.source_version;
}

const shortTime = new Intl.DateTimeFormat("zh-TW", {hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
const fullTime = new Intl.DateTimeFormat("zh-TW", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function reminderTime(seconds: number, compact = false) {
  const date = new Date(seconds * 1000);
  return (compact && date.toDateString() === new Date().toDateString() ? shortTime : fullTime).format(date);
}
