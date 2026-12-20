import type {companyAssignments} from "./companyAssignments";
import {Deadline} from "./ReminderDialog";

export function AssignmentStatus({status}: {status:NonNullable<ReturnType<typeof companyAssignments>>}) {
  const {state, at, count, title, ready} = status;
  return <div className="assignmentStatus" data-state={state}>
    <strong>{title}</strong>
    {at > 0 ? <span>
      {ready ? "更新於" : "上次成功"} <Deadline at={at}/>
      {!ready && <> · 當時 {count} 件</>}
    </span> : <span>{state === "denied" ? "請確認公司授權及帳號。" : "尚未取得完整清單。"}</span>}
  </div>;
}
