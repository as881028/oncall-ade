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
  if (retry.prefixed && (!scope || !question.startsWith(scope + " "))) return;
  if (cases.some(id => !visibleCase(b.cases[id]))) return;
  const opencode = ticketOpenCode(b);
  const reason = cases.some(id => b.cases[id].closed || b.cases[id].unlisted)
    ? "案件已結束或不在清單，請先核對現況。"
    : !b.model.cloud_chat || retry.company !== b.model.company
      ? "請先切回" + (retry.company ? opencode?.provider ?? "公司模型" : " ChatGPT 訂閱") + "再編輯。"
      : opencode?.approval;
  const text = retry.prefixed ? question.slice(scope.length + 1) : question;
  return {number, scope, text, reason};
}
