import type { Board, Item } from "./main";
import { visibleCase } from "./laterUpdates.ts";

function fold(text: string) {
  return text.normalize("NFKC").toUpperCase();
}

export function findCases(b: Board, query: string): Item[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const hits = [];
  for (const item of Object.values(b.cases)) {
    if (!visibleCase(item)) continue;
    if (terms.length) {
      const text = fold([item.id, item.title, item.service].join(" "));
      if (!terms.every(term => text.includes(term))) continue;
    }
    hits.push({
      item,
      exact: terms.includes(fold(item.id)),
      group: item.closed ? 2 : item.unlisted ? 1 : 0,
    });
  }
  // Live monitor samples advance updated on every poll. Keep active rows
  // stable when only that timestamp changes.
  hits.sort((a, b) =>
    Number(b.exact) - Number(a.exact) ||
    a.group - b.group ||
    (a.group === 0
      ? b.item.severity - a.item.severity || a.item.opened - b.item.opened
      : b.item.updated - a.item.updated) ||
    (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
  return hits.map(hit => hit.item);
}
