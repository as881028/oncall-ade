import React, { useState } from "react";
import { previewQuestion } from "./Requests";
import type { Board } from "./main";

export function PreviewTools({
  board,
  pending,
  go,
}: {
  board: Board;
  pending: number;
  go: (page: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function send(event: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const call = window.__TAURI__.core.invoke;
      if (event === "question")
        await previewQuestion();
      else await call("send_preview", { event });
      go(event === "queue" ? "主動巡檢" : "值班對話");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const assignment = <button className="previewAssignment" disabled={busy} onClick={() => void send("assignment")}>送出新派單</button>;
  if (!board.config.advanced_ui) return <div className="setting">
    {assignment}
    {error && <p role="alert">{error}</p>}
  </div>;
  return (
    <details className="previewTools">
      <summary>事件工具</summary>
      <p>只在本機預覽工作區新增事件，不會寫入外部系統。</p>
      <fieldset disabled={busy}>
        {board.model.enabled && (
          <button
            disabled={
              board.cases["REL-4827"]?.sessions.standard?.state === "running"
            }
            onClick={() => void send("recheck")}
          >
            {board.model.restored
              ? "讓 Harbor 拒絕讀取並重查"
              : "恢復 Harbor 讀取並重查"}
          </button>
        )}
        {assignment}
        <button onClick={() => void send("outage")}>
          {board.demo_outage ? "送出服務恢復" : "送出服務中斷"}
        </button>
        <button disabled={pending > 0} onClick={() => void send("question")}>
          {pending ? "已有待回覆提問" : "送出代理提問"}
        </button>
        <button
          disabled={!!board.watch.next}
          onClick={() => void send("queue")}
        >
          {board.watch.next ? "排隊巡檢中" : "啟動排隊超標巡檢"}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
