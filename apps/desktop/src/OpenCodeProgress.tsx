import React from "react";
export type Progress={phase:string;elapsed_ms:number;phase_elapsed_ms:number;finished:boolean;reason:string|null;failure_phase:string|null;tools:Array<{category:string;pending:number;running:number;transport_completed:number;failed:number;unknown:number;observed_ms:number}>};
const phases:Record<string,string>={preparing:"核對本案輸入",runtime:"確認 OpenCode 可用狀態",session:"確認本輪對話",dispatch:"送出查案請求",waiting:"等待同輪 OpenCode 回覆",receipt:"核對回條歸屬",validation:"核對回覆與來源",evidence:"核對引用與採用",delivery:"更新本輪畫面"};
const categories:Record<string,string>={skill:"技能載入",history:"歷史／回饋參考",sop:"SOP 參考",read_only_tool:"其他已觀察工具"};
const reasons:Record<string,string>={INPUT_UNCONFIRMED:"本案輸入或分派狀態未確認；請核對此案目前狀態。",RUNTIME_UNAVAILABLE:"尚未確認 OpenCode 可用；請核對既有 OpenCode 的啟動、登入與模型設定。",SESSION_UNCONFIRMED:"尚未確認本輪對話可用；請核對 OpenCode 同案狀態，不會自動另開一輪。",DISPATCH_UNCONFIRMED:"未確認送出成功；請先查看 OpenCode 是否已收到同輪請求，避免重複送出。",RECEIPT_UNAVAILABLE:"未取得有效回條；請查看同輪 OpenCode 執行狀態。",UPSTREAM_ERROR:"OpenCode 回報本輪錯誤；細項未經 ADE 確認，請在既有 OpenCode 核對。",BINDING_UNCONFIRMED:"無法核對本輪身分或訊息歸屬；不會顯示其他輪次的資料。",PERMISSION_REQUIRED:"觀察到 OpenCode 要求額外權限；請核對既有唯讀工具設定。",WAIT_TIMEOUT:"ADE 已停止等待，尚未確認 OpenCode 是否停止；請查看同輪狀態，不會自動重送。",STATE_CHANGED:"案件或執行狀態已改變；不會串接下一輪或重播舊答案。",ADOPTION_UNCONFIRMED:"回覆或來源採用未完成；若原文已收到可直接查看，證據判定另列。",DELIVERY_UNAVAILABLE:"本機畫面儲存尚未完成；正在重試本機提交，不會重新呼叫模型。"};
const seconds=(ms:number)=>(Math.max(0,ms)/1000).toFixed(1);
export function OpenCodeProgress({progress,received,compact,inRecord}:{progress:Progress|null|undefined;received:boolean;compact:boolean;inRecord?:boolean}) {
 if(!progress)return <div data-opencode-progress><strong>OpenCode 執行狀況</strong><p>尚無可核對的本輪紀錄。</p></div>;
 const p=progress;
 if (inRecord && p.finished && received) {
  return <div data-opencode-progress data-phase={p.phase} data-progress-finished="true">
   <strong>工具狀態</strong>
   {p.tools.length ? <ul>{p.tools.map(t => <li key={t.category} data-opencode-tool-category={t.category}
     data-running={t.running} data-failed={t.failed}>
     {t.category==="read_only_tool" ? "唯讀查詢" : categories[t.category] ?? "工具"}　
     {[[t.transport_completed,"已回傳"],[t.failed,"失敗"],[t.running,"執行中"],[t.pending,"等待中"],[t.unknown,"狀態未確認"]]
       .filter(([n])=>n).map(([n,label])=>label+" "+n+" 次").join("、")}
   </li>)}</ul> : <p>沒有工具紀錄。</p>}
   {p.reason && p.reason!=="ADOPTION_UNCONFIRMED" && <p data-opencode-progress-reason={p.reason}>{reasons[p.reason]}</p>}
  </div>;
 }
 const collapseTools = compact && received && p.finished && !p.reason && p.tools.length > 0 &&
  p.tools.every(t => t.transport_completed > 0 && t.pending === 0 && t.running === 0 && t.failed === 0 && t.unknown === 0);
 const tools = !p.tools.length ? <p>尚未觀察到可核對的工具事件。</p> : <ul>{p.tools.map(t =>
  <li key={t.category} data-opencode-tool-category={t.category} data-running={t.running} data-failed={t.failed}>
   {categories[t.category] ?? "分類尚未確認"}：待執行 {t.pending}、執行中 {t.running}、傳輸完成 {t.transport_completed}、回報失敗 {t.failed}、狀態未知 {t.unknown} · 首次觀察至目前／最後狀態變更 {seconds(t.observed_ms)} 秒
  </li>)}</ul>;
 return <div data-opencode-progress data-phase={p.phase} data-progress-finished={p.finished}>
  <strong>OpenCode 執行狀況</strong>
  <p>{p.finished ? received ? "本輪回覆已收到" : "ADE 已結束本輪等待，未收到可呈現的文字" : phases[p.phase] ?? "階段尚未確認"} · ADE 本輪經過 {seconds(p.elapsed_ms)} 秒</p>
  {!p.finished && <p>目前階段經過 {seconds(p.phase_elapsed_ms)} 秒；這是 ADE 觀察時間，不是模型計費耗時。</p>}
  {p.reason && <p data-opencode-progress-reason={p.reason}>未完成步驟：{phases[p.failure_phase ?? ""] ?? "尚未確認"} [{p.reason}] · {reasons[p.reason] ?? "細項尚未確認，請查看同輪 OpenCode 狀態。"}</p>}
  {collapseTools ? <details>
   <summary>工具傳輸完成 {p.tools.reduce((total,t) => total + t.transport_completed, 0)} 次 · 查看明細</summary>
   {tools}
  </details> : tools}
  {!!p.tools.length && <p>以上為最後觀察狀態，傳輸完成不代表資料已核對；未回報的步驟不推測，工具原文與思考不顯示於此。</p>}
 </div>;
}
