import type {DetailOrigin} from "./questionReturn";
import type {Item} from "./main";

export type DetailVisit = {
  origin: DetailOrigin;
  returning?: boolean;
  restore: () => void;
};

export type DetailShortcut = {slot:HTMLElement; ticket:Item; open:() => void};

// Keep the existing editors mounted. Only retain positions on the actual
// elements, so a refreshed or replaced editor never receives another draft.
export function rememberDetail({id, opened, alert, closed, assignee}:DetailOrigin, host:HTMLElement):DetailVisit {
  const active = document.activeElement;
  const focus = active instanceof HTMLElement && host.contains(active) ? active : null;
  const input = focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement ? focus : null;
  const start = input?.selectionStart, end = input?.selectionEnd, direction = input?.selectionDirection;
  const scroll = Array.from(host.querySelectorAll<HTMLElement>(".scroll"), node => ({
    node, top:node.scrollTop, left:node.scrollLeft,
  }));
  return {
    origin:{id, opened, alert, closed, assignee},
    restore() {
      if (!host.isConnected) return;
      const target = focus && host.contains(focus) ? focus : host.querySelector<HTMLElement>('.tabs [aria-pressed="true"]');
      target?.focus({preventScroll:true});
      if (input && target === input && start != null && end != null)
        input.setSelectionRange(start, end, direction ?? undefined);
      for (const {node,top,left} of scroll) {
        if (host.contains(node)) node.scrollTo(left, top);
      }
    },
  };
}
