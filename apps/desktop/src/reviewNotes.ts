import type {Board, Item} from "./main";
import {returnStatus} from "./returnStatus.ts";

type Note = {revision: number; opened: number; text: string};
export type ReviewNotes = ReadonlyMap<string, Note>;

export function editReviewNote(notes: ReviewNotes, c: Item, text: string): ReviewNotes {
  if (!c.review) return notes;
  const next = new Map(notes);
  if (text) next.set(c.id, {revision:c.review.revision, opened:c.opened, text});
  else next.delete(c.id);
  return next;
}

// The editor may move into a recovered alert. Identity belongs to the
// ticket and the host's review revision, never to the alert or the chat row.
export function currentReviewNotes(b: Board, notes: ReviewNotes, now: number): ReviewNotes {
  let next: Map<string, Note> | undefined;
  for (const [id, note] of notes) {
    const c = b.cases[id];
    if (c?.id === id && c.opened === note.opened && c.review?.revision === note.revision &&
        !c.source_check && c.contact?.next == null && returnStatus(b, c, now)?.state === "review") continue;
    next ??= new Map(notes);
    next.delete(id);
  }
  return next ?? notes;
}
