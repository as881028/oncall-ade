import React, { useLayoutEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import type { Board, Item } from "./main";
import type { LaterUpdate } from "./laterUpdates";
import { findCases } from "./caseSearch";
import { sourceGap } from "./NextAction";
import "./caseFinder.css";

type Proof = Extract<LaterUpdate, {kind: "proof"}>;

export function CaseFinder({b, visible, button, latest, status, inspect, ask}: {
  b: Board;
  visible: boolean;
  button: React.Ref<HTMLButtonElement>;
  latest: ReadonlyMap<string, Proof>;
  status: (c: Item) => string;
  inspect: (id: string, proof?: Proof) => void;
  ask: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, show] = useState(false);
  const [query, setQuery] = useState("");
  const hits = open ? findCases(b, query) : [];

  function close() {
    dialog.current?.close();
    show(false);
    setQuery("");
  }
  function begin() {
    if (!visible) return;
    if (!open) show(true);
    else input.current?.select();
  }
  useLayoutEffect(() => {
    if (!open) return;
    if (!visible) return close();
    dialog.current?.showModal();
    input.current?.focus();
  }, [open, visible]);

  function visit(c: Item, proof?: Proof) {
    // Close before focusing a control outside the modal.
    close();
    inspect(c.id, proof);
  }

  function keys(e: React.KeyboardEvent<HTMLDialogElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const fromInput = e.target === input.current;
    const enter = fromInput && e.key === "Enter";
    if (!enter && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = Array.from(list.current!.querySelectorAll<HTMLLIElement>(".caseHit"));
    const first = (row: HTMLLIElement) => row.querySelector<HTMLButtonElement>("button:enabled");
    if (enter) {
      const exact = query.trim().normalize("NFKC").toUpperCase() === hits[0]?.id.toUpperCase();
      const only = query.trim() && hits.length === 1;
      if (exact || only) first(rows[0])?.click();
      else if (rows.length) first(rows[0])?.focus();
      return;
    }
    // Follow the focused case across background updates instead of persisting a row number.
    const delta = e.key === "ArrowDown" ? 1 : -1;
    let index = fromInput && delta < 0 ? rows.length : rows.findIndex(row => row.contains(e.target as Node));
    for (index += delta; index >= 0 && index < rows.length; index += delta) {
      const target = first(rows[index]);
      if (target) return target.focus();
    }
    input.current?.focus();
  }

  return <>
    <button type="button" ref={button} className="findCase" aria-haspopup="dialog"
      aria-keyshortcuts="Control+f Meta+f" title="搜尋案件（⌘F / Ctrl+F）" onClick={begin}>
      <Search size={15}/>找案
    </button>
    <dialog ref={dialog} className="caseFinder" aria-label="搜尋值班案件"
      onKeyDown={keys} onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      {open && <div className="finderContent">
        <div className="finderBar">
          <Search size={19}/>
          <input ref={input} className="caseQuery" aria-label="搜尋單號、標題或服務"
            placeholder="搜尋單號、標題或服務" autoComplete="off" spellCheck={false} maxLength={160}
            value={query} onChange={e => {
              setQuery(e.target.value);
              if (list.current) list.current.scrollTop = 0;
            }}/>
          <button type="button" aria-label="關閉找案" onClick={close}><X size={17}/></button>
        </div>
        <div className="finderStatus">
          <strong role="status">{query.trim() ? "符合" : "可查看"} {hits.length} 件</strong>
          {sourceGap(b) ? "來源待確認，顯示已載入資料" : "只搜尋本機工作區"}
        </div>
        <ul ref={list} className="caseHits" aria-label="搜尋結果">
          {hits.map(c => {
            const proof = latest.get(c.id);
            const canAsk = !c.closed && !c.unlisted && c.sessions.standard?.state !== "running";
            const hasCard = !c.closed || c.alert;
            return <li className="caseHit" key={c.id} data-hit={c.id}>
              <button type="button" className="goCase" disabled={!hasCard} onClick={() => visit(c)}>
                <span><b>{c.id}</b> · {c.service} · <strong>{status(c)}</strong></span>
                <span>{c.title}</span>
                {!hasCard && !proof && <small>沒有可定位的對話紀錄</small>}
              </button>
              {proof && <button type="button" className="findProof"
                aria-label={c.id + " 查看查證依據"}
                title={new Date(proof.at * 1000).toLocaleString("zh-TW") + " 查證依據"}
                onClick={() => visit(c, proof)}>查證依據</button>}
              {canAsk && <button type="button" className="findAsk" aria-label={"追問 " + c.id}
                onClick={() => { close(); ask(c.id); }}>追問</button>}
            </li>;
          })}
          {!hits.length && <li className="noCase">
            {query.trim() ? "找不到相符的案件，請核對單號或減少關鍵字。" : "目前沒有可查看的案件。"}
          </li>}
        </ul>
        <small className="finderHelp">↑ ↓ 選擇　Enter 查看　Esc 返回　追問需另行送出</small>
      </div>}
    </dialog>
  </>;
}
