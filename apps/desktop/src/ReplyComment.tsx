import {useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {MessageSquareText, X} from "lucide-react";
import type {Item} from "./main";
import {Deadline} from "./ReminderDialog";
import {replyComment} from "./dailyReplies";
import "./replyComment.css";

type Proof = NonNullable<Item["reply_comment"]>;
type Read = (id:string, expected:Proof, epoch:number) => Promise<string>;
const fetchComment:Read = (id, expected, epoch) =>
  window.__TAURI__.core.invoke<string>("preview_reply", {id, expected, epoch});
type Preview = {state:"loading"} | {state:"failed"; message:string} | {state:"ready"; body:string};

// The live preview is separate from the sources used to produce the answer.
// The two clocks need not agree about when the comment arrived.
export function AnswerComment({item, now}: {item:Item; now:number}) {
  const proof = item.reply_comment;
  if (!proof || proof.at > now || !item.comment_epoch || !replyComment(item, false)) return null;
  return <div className="answerComment" data-comment-case={item.id}>
    <span><b>{item.id}</b> · 最新公開留言 · <Deadline at={proof.at}/>
      <small>此預覽未納入原查證</small>
    </span>
    <ReplyCommentButton item={item}/>
  </div>;
}

// Each registration and revision owns a separate lifetime. A normal poll
// replaces the item object, but must not initiate another read or close it.
export function ReplyCommentButton({item, load=fetchComment}: {item:Item; load?:Read}) {
  const proof = item.reply_comment;
  if (!proof || !item.comment_epoch) return null;
  const key = JSON.stringify([item.id, item.comment_epoch, proof.registered, proof.from, proof.through, proof.at]);
  return <Reader key={key} id={item.id} expected={proof} epoch={item.comment_epoch} load={load}/>;
}

function Reader({id, expected, epoch, load}: {id:string; expected:Proof; epoch:number; load:Read}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [preview, setPreview] = useState<Preview>();
  const open = !!preview;
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    el.showModal();
    return () => {
      request.current++;
      el.close();
    };
  }, [open]);
  function close() {
    request.current++;
    dialog.current?.close();
    setPreview(undefined);
    trigger.current?.focus({preventScroll:true});
  }
  async function read() {
    if (open) return;
    const token = ++request.current;
    setPreview({state:"loading"});
    try {
      const body = await load(id, expected, epoch);
      if (token === request.current) setPreview({state:"ready", body});
    } catch (error) {
      // Never pass through raw network or parsing errors to the conversation.
      const message = error === "來源暫時限制讀取，請稍後再試。" ? error
        : "目前無法核對這則公開留言，請到工單來源確認。";
      if (token === request.current) setPreview({state:"failed", message});
    }
  }
  return <>
    <button type="button" className="viewReplyComment" ref={trigger} aria-haspopup="dialog"
      aria-label={id + " 查看最新的他人公開留言"} onClick={read}>
      <MessageSquareText size={14} aria-hidden="true"/>查看留言
    </button>
    {preview && createPortal(<dialog className="replyCommentDialog" ref={dialog}
      aria-labelledby="replyCommentTitle" onCancel={e => {e.preventDefault(); close();}}>
      <header>
        <h2 id="replyCommentTitle">{id} · 他人公開留言</h2>
        <button type="button" className="closeReplyComment" onClick={close}>
          <X size={15} aria-hidden="true"/>關閉
        </button>
      </header>
      <div className="replyCommentTime">登記回覆後最新一則 · <Deadline at={expected.at}/></div>
      {preview.state === "ready"
        ? <div className="replyCommentBody" tabIndex={0}>{preview.body}</div>
        : <p role="status">{preview.state === "loading" ? "正在核對工單與留言…" : preview.message}</p>}
      <footer>唯讀預覽 · 關閉後不保留原文，也不會自動送給模型</footer>
    </dialog>,document.body)}
  </>;
}
