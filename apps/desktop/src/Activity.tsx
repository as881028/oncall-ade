import React from "react";
import { AnswerText } from "./AnswerText";
import { Converter } from "opencc-js";
import type { Advice, Board } from "./main";
import { ChevronRight, AlertCircle, CheckCircle2, Clock3 } from "lucide-react";
const convert = Converter({ from: "cn", to: "tw" });
export const tw = (text: string) => convert(text);
export function InvestigationBrief({conclusion, advice}: {conclusion: string; advice: Advice}) {
  return (
    <dl className="investigationBrief" aria-label="查證結果">
      <div>
        <dt>結論</dt>
        <dd data-part="conclusion"><AnswerText text={conclusion}/></dd>
      </div>
      {advice.gap.trim() && <div>
        <dt>待確認</dt>
        <dd data-part="gap"><AnswerText text={advice.gap}/></dd>
      </div>}
      <div>
        <dt>下一步</dt>
        <dd data-part="next"><AnswerText text={advice.next}/></dd>
      </div>
    </dl>
  );
}
export function Evidence({
  rows,
  expanded = false,
  raw = false,
}: {
  rows: string[];
  expanded?: boolean;
  raw?: boolean;
}) {
  if (!rows.length) return null;
  return (
    <details className="proofList" data-raw={raw || undefined} open={expanded || undefined}>
      <summary>{raw ? "查證依據" : "查了哪些資料？"}（{rows.length}）</summary>
      {rows.map((line, i) => {
        if (raw || line.startsWith("MCP OpenCode · ")) return <div key={i} className="proofRow">{line}</div>;
        const [source, ...rest] = line.split(" · ");
        const detail = rest.join(" · ");
        const label: Record<string, string> = {
          "logs.read": "服務紀錄",
          "sop.read": "處理手冊",
          "monitor.read": "監控數據",
          "jira.search": "相似案件",
          "config.read": "服務設定",
        };
        return (
          <div key={i} className="proofRow">
            <b>{label[source] || source}</b>
            <span>
              {detail
                .replace(/\b\d{10}\b/g, (v) =>
                  new Date(Number(v) * 1000).toLocaleString("zh-TW", {
                    hour12: false,
                  }),
                )
                .replace("權限不足，未完成", "沒有讀取權限，這次未能確認。")}
            </span>
          </div>
        );
      })}
    </details>
  );
}
export function ActivityFeed({
  b,
  go,
  open,
}: {
  b: Board;
  go: (s: string) => void;
  open: (s: string) => void;
}) {
  const items = b.notices.map((msg, i) => {
    const item = Object.values(b.cases).find((c) =>
      msg.split(" ").includes(c.id),
    );
    const runner = msg.includes("Runner"),
      error = msg.includes("受阻"),
      done = msg.includes("完成"),
      recovered = msg.includes("已恢復");
    const title = msg.startsWith("觀察有變 · ") || msg.startsWith("提醒到期 · ") ? msg : runner
      ? recovered
        ? "GitLab 排隊量已回落"
        : error
          ? "無法查詢 GitLab Runner"
          : "GitLab 排隊量超過門檻"
      : item
        ? (msg.includes("已收到 OpenCode 回覆") ? "已收到回覆，證據待核對" : recovered
            ? "告警已解除"
            : error
              ? "調查未完成"
              : done
                ? "調查完成"
                : "收到新事件") +
          " · " +
          item.id
        : msg.startsWith("本輪")
          ? "收到 " + msg.split(" ")[1] + " 則監控告警"
          : msg;
    const detail =
      item?.title || (runner ? "查看排隊量和可用的 Runner" : "前往值班對話");
    const Icon = error
      ? AlertCircle
      : done || recovered
        ? CheckCircle2
        : Clock3;
    return (
      <button
        className="activityItem"
        key={i}
        onClick={() =>
          item ? open(item.id) : go(runner ? "主動巡檢" : "值班對話")
        }
      >
        <Icon
          size={19}
          color={error ? "#b74721" : done || recovered ? "#087960" : "#3973bd"}
        />
        <span>
          <strong>{title}</strong>
          <small>{detail}</small>
        </span>
        {!!b.notice_times?.[i] && (
          <small>
            {new Date(b.notice_times[i] * 1000).toLocaleString("zh-TW", {
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
          </small>
        )}
        <ChevronRight size={16} />
      </button>
    );
  });
  return (
    <section className="activityFeed">
      <h2>最近通知</h2>
      {items.length ? (
        items
      ) : (
        <p>還沒有新通知。有新告警或調查結果時，會列在這裡。</p>
      )}
    </section>
  );
}
