import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Board } from "./main";
import { recentChecks, checkWarnings, type RecentCheck } from "./recentChecks";
import "./recentCheck.css";

const labels = {standard: "標準調查", personal: "個人查證", chat: "對話追問"};

function sameSecond(checks: RecentCheck[], check: RecentCheck) {
  return checks.some(other => other.time === check.time && other.kind !== check.kind &&
    (other.order === undefined || check.order === undefined || other.order === check.order));
}

// Only keep the selected key. A refresh must not replace the answer under
// the reader or keep displaying a result that has lost visibility.
export function RecentCheckHint({b, id, gap, input, time}: {
  b: Board; id: string; gap: boolean; input: React.RefObject<HTMLInputElement | null>;
  time: (at: number) => string;
}) {
  const checks = useMemo(() => recentChecks(b, id), [b, id]);
  const [key, select] = useState<string>();
  const preview = useRef<HTMLDialogElement>(null);
  const selection = useRef<[number, number, "forward" | "backward" | "none"]>([0, 0, "none"]);
  const latest = checks[0];
  const index = checks.findIndex(check => check.key === key);
  const selected = checks[index];
  const opened = key !== undefined;
  useLayoutEffect(() => {
    const dialog = preview.current;
    if (opened && dialog && !dialog.open) dialog.showModal();
  }, [opened]);
  useLayoutEffect(() => {
    if (opened) preview.current?.querySelector(".checkBody")?.scrollTo(0, 0);
  }, [key]);

  function inspect() {
    const el = input.current;
    if (el) selection.current = [el.selectionStart ?? 0, el.selectionEnd ?? 0, el.selectionDirection ?? "none"];
    select(latest.key);
  }
  function close() {
    preview.current?.close();
    select(undefined);
    input.current?.focus({preventScroll: true});
    input.current?.setSelectionRange(...selection.current);
  }
  function warnings(check: RecentCheck) {
    const items = checkWarnings(b, id, check, gap);
    if (sameSecond(checks, check)) items.push("同秒另有查證，先後未定");
    return items.length ? <span className="checkWarning">{items.join(" · ")}</span> : null;
  }

  if (!latest && !opened) return null;
  return <>
    {latest && <div className="recentCheck" data-case={id}>
      <button type="button" className="inspectCheck" aria-haspopup="dialog" onClick={inspect}>
        最近查證 · {time(latest.time)} · 看原答與依據
      </button>
      {warnings(latest)}
    </div>}
    {opened && <dialog className="checkPreview" aria-labelledby="checkHeading" ref={preview}
      onCancel={e => {e.preventDefault(); close();}}>
      <div className="checkHead">
        <h2 id="checkHeading">{id} · 查證紀錄</h2>
        <button type="button" className="backToDraft" onClick={close}>回到草稿</button>
      </div>
      {selected ? <>
        <div className="checkStatus">
          <strong>{time(selected.time)} · {labels[selected.kind]}</strong>
          {index > 0 && <button type="button" onClick={() => select(latest.key)}>查看最近一筆</button>}
          {warnings(selected)}
        </div>
        <div className="checkBody">
          {selected.topics.length > 1 && <p>查證範圍 · {selected.topics.join("、")}</p>}
          {selected.question && <p className="checkQuestion">{selected.question}</p>}
          <h3>當時結論</h3>
          <p className="checkConclusion">{selected.answer}</p>
          {selected.advice?.gap.trim() && <><h3>當時待確認</h3><p>{selected.advice.gap}</p></>}
          {selected.advice?.next.trim() && <><h3>當時建議</h3><p>{selected.advice.next}</p></>}
          <h3>原始依據 · {selected.evidence.length} 筆</h3>
          {selected.evidence.map((line, i) => <div key={i} className="proofRow">{line}</div>)}
        </div>
        {checks.length > 1 && <div className="checkPages" role="group" aria-label="切換查證紀錄">
          <button type="button" className="olderCheck" disabled={index + 1 >= checks.length}
            onClick={() => select(checks[index + 1].key)}>較早一筆</button>
          <small>第 {index + 1} / {checks.length} 筆</small>
          <button type="button" className="newerCheck" disabled={!index}
            onClick={() => select(checks[index - 1].key)}>較新一筆</button>
        </div>}
      </> : <p className="checkBody">這筆查證已無法查看，請回到草稿確認目前案件。</p>}
    </dialog>}
  </>;
}
