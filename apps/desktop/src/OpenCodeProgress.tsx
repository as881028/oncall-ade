import React from "react";
export type Progress={phase:string;elapsed_ms:number;phase_elapsed_ms:number;finished:boolean;reason:string|null;failure_phase:string|null;tools:Array<{category:string;pending:number;running:number;transport_completed:number;failed:number;unknown:number;observed_ms:number}>};
const phases:Record<string,string>={
 preparing:"確認工單",runtime:"連線到 OpenCode",session:"開啟對話",dispatch:"送出問題",
 waiting:"等候回覆",receipt:"確認是哪一則回覆",validation:"核對資料來源",evidence:"比對原文",delivery:"更新畫面"
};
const categories:Record<string,string>={skill:"載入技能",history:"舊工單與回饋",sop:"操作手冊",read_only_tool:"唯讀查詢"};
const reasons:Record<string,string>={
 INPUT_UNCONFIRMED:"請確認這張工單還在你的清單裡。",RUNTIME_UNAVAILABLE:"請檢查 OpenCode 有沒有連上、是否已登入。",
 SESSION_UNCONFIRMED:"找不到原本的對話，請到 OpenCode 查看。",DISPATCH_UNCONFIRMED:"不確定問題有沒有送到，先別重送。",
 RECEIPT_UNAVAILABLE:"讀不到查詢紀錄。",UPSTREAM_ERROR:"OpenCode 回報錯誤，請查看原對話。",
 BINDING_UNCONFIRMED:"無法確認這則回覆屬於哪個問題。",PERMISSION_REQUIRED:"OpenCode 需要額外的權限。",
 WAIT_TIMEOUT:"等候逾時，OpenCode 可能還在查。",STATE_CHANGED:"工單或查詢狀態有變。",
 ADOPTION_UNCONFIRMED:"回覆裡的資料還要再確認。",DELIVERY_UNAVAILABLE:"正在重新儲存，不會重送問題。"
};
const seconds=(ms:number)=>(Math.max(0,ms)/1000).toFixed(1);
export function OpenCodeProgress({progress:p,received}:{progress?:Progress|null;received:boolean}) {
 if(!p)return <div data-opencode-progress>目前沒有查詢紀錄。</div>;
 return <div data-opencode-progress data-phase={p.phase} data-progress-finished={p.finished}>
   {p.tools.length ? <ul>{p.tools.map(t => <li key={t.category} data-opencode-tool-category={t.category}
     data-running={t.running} data-failed={t.failed}>
     {categories[t.category] ?? "其他查詢"}　
     {[[t.transport_completed,"已回傳"],[t.failed,"失敗"],[t.running,"執行中"],[t.pending,"等待中"],[t.unknown,"狀態不明"]]
       .filter(([n])=>n).map(([n,label])=>label+" "+n+" 次").join("、")}
   </li>)}</ul> : <p>沒有工具紀錄。</p>}
   {p.reason && <p data-opencode-progress-reason={p.reason}>{reasons[p.reason] ?? "請到 OpenCode 查看原對話。"}</p>}
   <details>
     <summary>技術細節</summary>
     <p>{p.finished ? received ? "已收到回覆" : "沒收到回覆" : phases[p.phase]} · 共 {seconds(p.elapsed_ms)} 秒</p>
     {!p.finished && <p>這個步驟已等了 {seconds(p.phase_elapsed_ms)} 秒</p>}
     {p.reason && <p>{phases[p.failure_phase ?? ""] ?? "步驟不明"} [{p.reason}]</p>}
     {p.tools.map(t => <p key={t.category}>{categories[t.category] ?? "其他查詢"} · {seconds(t.observed_ms)} 秒</p>)}
     <p>時間從 ADE 開始查詢算起。工具有回傳資料，內容仍需核對。</p>
   </details>
 </div>;
}
