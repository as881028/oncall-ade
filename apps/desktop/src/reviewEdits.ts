import type {Board, Item} from "./main";
import {returnStatus} from "./returnStatus.ts";
import {hasReturnDraft} from "./returnCases.ts";

type Edit = {revision: number; opened: number; text: string} & (
  | {kind: "review"}
  | {kind: "draft"; original: string; approved: number; version?: string}
);
export type ReviewEdits = ReadonlyMap<string, Edit>;

// A verified comment from the operator advances the source cursor but keeps
// the original approval. All other source changes require a new review.
const basis = (c: Item) => c.reply_base ?? c.source_version;

export function editReviewText(edits: ReviewEdits, c: Item, text: string): ReviewEdits {
  if (!c.review) return edits;
  const next = new Map(edits);
  const item = {revision:c.review.revision, opened:c.opened, text};
  if (hasReturnDraft(c)) {
    // A cleared textarea must stay empty while the operator rewrites it.
    if (text === c.review.draft) next.delete(c.id);
    else next.set(c.id, {...item, kind:"draft", original:c.review.draft, approved:c.review.at, version:basis(c)});
  } else if (c.prompt?.kind === "review" && !c.review.at) {
    if (text) next.set(c.id, {...item, kind:"review"});
    else next.delete(c.id);
  }
  return next;
}

function matches(b: Board, id: string, edit: Edit, now: number) {
  const c = b.cases[id];
  if (c?.id !== id || c.opened !== edit.opened || c.review?.revision !== edit.revision ||
      c.source_check || c.contact?.next != null) return false;
  const status = returnStatus(b, c, now)?.state;
  if (edit.kind === "review") return status === "review";
  return (status === "ready" || status === "check" || status === "later") &&
    c.review.at === edit.approved && c.review.draft === edit.original && basis(c) === edit.version;
}

// The editor may move into a recovered alert. Identity belongs to the
// ticket and the host's review revision, never to the alert or the chat row.
export function currentReviewEdits(b: Board, edits: ReviewEdits, now: number): ReviewEdits {
  let next: Map<string, Edit> | undefined;
  for (const [id, edit] of edits) {
    if (matches(b, id, edit, now)) continue;
    next ??= new Map(edits);
    next.delete(id);
  }
  return next ?? edits;
}

export function resumeKind(c: Item, edit: Edit) {
  if (!edit.text.trim()) return;
  if (edit.kind === "review") return "review";
  if (edit.text.trim() === edit.original.trim()) return;
  return c.reply_base != null ? "check" : "draft";
}

// Both entry points use the same version-checked list. Never copy editor
// values, original drafts or approval notes into the navigation data.
export function unfinishedEdits(b: Board, current: ReviewEdits) {
  const groups = new Map<NonNullable<ReturnType<typeof resumeKind>>, {id: string; key: string}[]>();
  for (const [id, entry] of current) {
    const kind = resumeKind(b.cases[id], entry);
    if (!kind) continue;
    const rows = groups.get(kind) ?? [];
    rows.push({id, key:JSON.stringify([id, entry.opened, entry.revision, kind])});
    groups.set(kind, rows);
  }
  return Array.from(groups);
}
