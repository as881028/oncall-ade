import type {Board, Item} from "./main";
import type {Task} from "./NextAction";
import {visibleCase} from "./laterUpdates.ts";
import {sourceGap, taskOrder} from "./workPriority.ts";

type Reviewed = Task & {review: NonNullable<Item["review"]>};
type Entry = {id: string; title: string; at: number; until: number; own: boolean; revision: number};
export type ReturnCases = {gap: boolean; ready: Entry[]; check: Entry[]; later: Entry[]};

// Only the host can open the draft stage. A recovery, an investigation result
// or a model's proposed reply cannot authorize a return.
export function hasReturnDraft(c: Item): c is Reviewed {
  const {prompt, review} = c;
  return !!(visibleCase(c) && !c.closed && !c.alert && !c.changed && !c.unlisted &&
    !c.observation.since && c.contact?.next == null &&
    (!c.sessions.standard || c.sessions.standard.state === "done") &&
    prompt?.kind === "draft" && prompt.updated === c.updated && prompt.severity === c.severity &&
    review && review.at > 0 && review.draft.trim() && !review.reason && prompt.revision === review.revision);
}

export function draftGroup(c: Reviewed) {
  return c.prompt.until ? "later" : c.reply_base != null ? "check" : "ready";
}

export function returnCases(b: Board, now?: number): ReturnCases {
  const result: ReturnCases = {gap: sourceGap(b, now), ready: [], check: [], later: []};
  if (!b.model.enabled || result.gap) return result;
  for (const c of Object.values(b.cases).filter(hasReturnDraft).sort(taskOrder)) {
    const own = c.reply_base != null;
    const group = result[draftGroup(c)];
    group.push({id: c.id, title: c.title, at: c.review.at, revision: c.review.revision, until: c.prompt.until, own});
  }
  return result;
}

export function returnSummary({ready, check}: ReturnCases) {
  return [ready.length && "可轉回 " + ready.length + " 件",
    check.length && "確認是否已回覆 " + check.length + " 件"].filter(Boolean).join(" · ");
}
