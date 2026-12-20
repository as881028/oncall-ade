import type {Board} from "./main";

export type AssignmentSnapshot = {
  state: "unconfigured" | "loading" | "ready" | "partial" | "unavailable" | "denied";
  at: number;
  count: number;
};

const notices = {
  unconfigured: "尚未設定公司工單來源",
  loading: "正在讀取公司工單",
  partial: "公司工單清單不完整",
  unavailable: "公司工單來源無法連線",
  denied: "公司工單存取已拒絕",
  stale: "公司工單清單已過期",
};

// A zero is meaningful only on a fresh, complete snapshot. Never infer it
// from a missing list or from the presence of a working monitor or model.
export function companyAssignments(b: Board, now = Math.floor(Date.now() / 1000)) {
  if (!b.model.company) return;
  const snapshot = b.assignments;
  let state: AssignmentSnapshot["state"] | "stale" = snapshot?.state ?? "unconfigured";
  const valid = snapshot && state !== "unconfigured" && state !== "denied" &&
    Number.isSafeInteger(snapshot.at) && snapshot.at > 0 && snapshot.at <= now &&
    Number.isSafeInteger(snapshot.count) && snapshot.count >= 0;
  const at = valid ? snapshot.at : 0;
  const count = valid ? snapshot.count : undefined;
  if (state === "ready") {
    if (!valid) state = "unavailable";
    else if (now - at > 90) state = "stale";
  }
  const ready = state === "ready";
  const title = state !== "ready" ? notices[state] :
    count ? "公司未結工單 " + count + " 件" : "已確認目前沒有公司未結工單";
  return {state, at, count, ready, title};
}
