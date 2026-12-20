import React, {useLayoutEffect, useState} from "react";
import {createPortal} from "react-dom";
import type {DetailShortcut} from "./detailVisit";
import type {Board} from "./main";
import {availableReplies, questionTargets, type QuestionEvent, type QuestionHistory, type QuestionPoint} from "./questionReturn";

export function useQuestionLinks(b: Board, lines: Parameters<typeof questionTargets>[1],
  history:QuestionHistory, change:(event:QuestionEvent) => void, visible: boolean,
  feed: React.RefObject<HTMLDivElement | null>, showFrom: (index:number) => void,
  detail?:DetailShortcut) {
  const [selected, select] = useState<number>();
  const [jump, move] = useState<QuestionPoint>();
  const {pending, reply:chosen} = questionTargets(b, lines, selected);
  const ready = availableReplies(b, lines, history.saved, chosen);
  const reply = ready[0];
  const current = pending.find(p => p.token === selected);

  // Manual selection is separate from interruptions. Losing visibility drops the
  // reference permanently, even if the ticket is later assigned back.
  useLayoutEffect(() => {
    if (selected && !current && !chosen) select(undefined);
  }, [selected, current?.token, chosen?.token]);

  function visit(point:QuestionPoint) {
    const index = lines.findIndex(row => row.id === point.line);
    if (index < 0) return;
    if (point !== reply) select(point.token);
    showFrom(Math.max(0, index - 1));
    move(point);
  }

  // A queue slot can be reused before the click is rendered. Never focus the
  // replacement question. A reply arriving during editing only adds a link.
  useLayoutEffect(() => {
    if (!jump) return;
    move(undefined);
    if (!visible || !feed.current) return;
    const target = current?.token === jump.token ? current : ready.find(p => p.token === jump.token);
    if (target?.token !== jump.token || target.line !== jump.line) return;
    const row = feed.current.querySelector<HTMLElement>('.msg[data-line="' + target.line + '"]');
    if (!row) return;
    row.focus({preventScroll:true});
    // Keep the progress heading and preceding question in view even when
    // the evidence preview is taller than the available conversation area.
    const anchor = target.line === "waiting" ? row.querySelector(".checking") ?? row : row;
    anchor.scrollIntoView({block:target === current ? "center" : "start"});
    if (target !== current) {
      change({opened:target.token});
      if (target.token === selected) select(undefined);
    }
  }, [jump, visible, feed, current, ready, selected, change]);

  const label = "查看追問結果" + (ready.length > 1 ? " · " + ready.length + " 件" : "");
  const buttons = <span role="status" aria-atomic="true">
    {pending.length > 0 && <button type="button" className="pendingQuestions"
      title="前往等待中的問題與查證進度" onClick={() => visit(current ?? pending[0])}>
      追問待回覆 {pending.length} 件
    </button>}
    {reply && <button key={reply.token} type="button" className="questionResult" onClick={() => visit(reply)}
      title={chosen ? "查看剛才選取的追問" : "查看處理其他工作時收到的回覆"}>
      {label}
    </button>}
    {reply && detail && !visible && createPortal(
      <button key={reply.token} type="button" className="detailQuestionResult"
        title="前往值班對話查看回覆，之後可返回這張工單"
        onMouseDown={event => event.preventDefault()}
        onClick={() => { detail.open(); visit(reply); }}>
        {label}
      </button>, detail.slot)}
  </span>;
  function steps(line:string) {
    if (pending.length < 2) return null;
    const index = pending.findIndex(p => p.line === line);
    if (index < 0) return null;
    return <div className="questionSteps" role="group" aria-label="等待中的追問">
      {index > 0 && <button type="button" onClick={() => visit(pending[index-1])}>上一題</button>}
      <small>等待回覆 {index+1} / {pending.length}</small>
      {index+1 < pending.length && <button type="button" onClick={() => visit(pending[index+1])}>下一題</button>}
    </div>;
  }
  // A queue index can change owners. Don't preserve a focused DOM node
  // when another question takes over the same slot.
  function key(line:string) {
    const point = pending.find(p => p.line === (line === "asking" ? "waiting" : line));
    return point ? line + "-" + point.token : line;
  }
  return {buttons, steps, key};
}
