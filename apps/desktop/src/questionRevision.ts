import type { Board } from "./main";
import { visibleCase } from "./laterUpdates.ts";
import { ticketOpenCode } from "./ticketInvestigation.ts";

type Message = Board["agent"]["messages"][number];

export type Revision = {
  number: number;
  scope: string;
  text: string;
  reason?: string;
};

// Use the host's failure marker. An answer without citations can be a
// successful direct answer, and a case ID alone doesn't imply a scoped turn.
export function revisionFor(b: Board, m: Message): Revision | undefined {
  const {sent, retry, number, question} = m;
  if (!b.model.enabled || !retry || !sent || sent.automatic || !question || m.sop || m.page || m.evidence.length)
    return;
  const scope = retry.scope ?? "";
  const cases = sent.cases ?? [];
  if (scope && (cases.length !== 1 || cases[0] !== scope)) return;
  if (retry.prefixed && (!scope || (!retry.volatile && !question.startsWith(scope + " ")))) return;
  if (cases.some(id => !visibleCase(b.cases[id]))) return;
  const opencode = ticketOpenCode(b);
  const reason = cases.some(id => b.cases[id].closed || b.cases[id].unlisted)
    ? "案件已結束或不在清單，請先核對現況。"
    : retry.company !== b.model.company
      ? "請回到原本的" + (retry.company ? "公司" : "個人") + "工作區再編輯。"
    : !b.model.cloud_chat || (!opencode && (b.model.company || b.model.analysis_engine))
      ? "請先切回 OpenCode 再編輯。"
      : undefined;
  // Native text is projected without a routing prefix. When its lease has
  // expired, allow retyping but never offer a saved receipt as user input.
  const text = retry.volatile
    ? (b.model.question_links?.volatile?.includes(`agent-${number}-q`) ? question : "")
    : retry.prefixed ? question.slice(scope.length + 1) : question;
  return {number, scope, text, reason};
}
