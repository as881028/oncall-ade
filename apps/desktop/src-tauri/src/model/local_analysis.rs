//! Explicit same-case read-only input, not a management command or queue item.
//! Only the validated text crosses the already-approved native model route.
use super::*;
#[derive(Clone, PartialEq)]
pub(crate) struct Text(String);
impl Text {
    pub(crate) fn as_str(&self)->&str { &self.0 }
    // Only explicit analysis callers supply a fixed action heading built from
    // their authorized case set. The delimiter is syntax, never a value grant.
    pub(super) fn headed(raw:&str, headings:&[String])->Result<Self,String> {
        if let Ok(text)=Self::parse(raw) { return Ok(text); }
        let invalid="分析標題或正文無法安全確認，未送出";
        if raw.len()>1024 || raw.chars().count()>900 {return Err(invalid.into());}
        let q=raw.trim();
        for heading in headings {
            if heading.len()>200 || heading.contains([':', '：', '=', '＝']) || check_text(heading).is_err() {continue;}
            if q.get(..heading.len()).is_none_or(|prefix|!prefix.eq_ignore_ascii_case(heading)) {continue;}
            let suffix=&q[heading.len()..];
            let Some(body)=suffix.strip_prefix(':').or_else(||suffix.strip_prefix('：')) else {continue;};
            Self::parse(body)?; // Full bounded body, including every trailing byte.
            return Ok(Self(raw.into()));
        }
        Err(invalid.into())
    }
    pub(crate) fn parse(raw:&str)->Result<Self,String> {
        if raw.trim().is_empty() || raw.len()>1024 || raw.chars().count()>900
            || raw.chars().any(|c| matches!(c, ':'|'='|'：'|'＝') || (c.is_control() && !c.is_whitespace())
                || matches!(c,'\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}')) {
            return Err("分析文字格式無法安全確認，未送出".into());
        }
        // No decoding, URL hiding, value stripping or credential-name exceptions.
        // The complete bounded description must satisfy value and prose checks.
        crate::privacy::check_history_summary(raw)?;
        Ok(Self(raw.into()))
    }
}
#[derive(Clone, PartialEq)]
pub(crate) struct Input {
    text: Text,
    case: String,
    generation:u64,
    source:String,
    company:bool,
    reset:u64,
}
fn visible(b:&Board,input:&Input,t:u64)->bool {
    b.model.enabled && b.model.cloud_chat && b.model.analysis_engine=="opencode"
        && b.model.company==input.company && b.model.reset_at==input.reset
        && dispatch::available(b,&input.case)
        && b.cases.get(&input.case).is_some_and(|c|dispatch::source_current(b,c,t))
        && crate::native::source(b,&input.case,t).as_deref()==Some(input.source.as_str())
}
// Called only by the existing explicit case-followup or scoped-retry entry.
// No general-question or management-command parser can select this channel.
pub(super) fn submit(b:&mut Board,id:&str,raw:&str,t:u64)->Result<(),String> {
    let text=Text::parse(raw)?;
    if !b.config.onboarded || !b.model.enabled || !b.model.cloud_chat
        || b.model.analysis_engine!="opencode" || !b.model.question.is_empty() || !b.model.queued.is_empty()
        || !dispatch::available(b,id) || b.cases[id].alert || !dispatch::source_current(b,&b.cases[id],t) {
        return Err("本案暫存分析目前不可用，未送出".into());
    }
    let ids=dispatch::check_scope(b,raw,t)?;
    if ids.iter().any(|other|other!=id) || !dispatch::within_ticket(b,id,raw,t) {
        return Err("請保留原案件範圍，未送出".into());
    }
    let mut next=b.clone();
    // A fixed, explicit receipt is durable; the actual text never enters it.
    let receipt=format!("{id} 本機暫存分析問題（原文不保存）");
    check_text(&receipt)?;
    accept_chat(&mut next,receipt,Some(id.into()),vec![id.into()],t)?;
    let generation=next.cases[id].sessions.get("standard").filter(|s|s.agent_dispatch && s.state=="running").ok_or("本案調查尚未綁定")?.generation;
    let source=crate::native::source(&next,id,t).ok_or("來源尚未綁定")?;
    let input=Input{text,case:id.into(),generation,source,company:next.model.company,reset:next.model.reset_at};
    next.model.local_analysis.insert(next.model.chat_id,input);
    while next.model.local_analysis.len()>8 {next.model.local_analysis.pop_first();}
    next.model.subscription=true;
    *b=next;
    Ok(())
}
pub(crate) fn for_prompt<'a>(b:&'a Board,id:&str,chat:u64)->Result<Option<&'a Text>,String> {
    let Some(input)=b.model.local_analysis.get(&chat) else {return Ok(None)};
    if input.case!=id || b.model.chat_id!=chat || !visible(b,input,now())
        || !b.cases[id].sessions.get("standard").is_some_and(|s|s.generation==input.generation && s.state=="running") {
        return Err("暫存分析綁定已失效，未送出".into());
    }
    Ok(Some(&input.text))
}
// Exported Board copy only. Never called on the live/persisted Board.
pub(super) fn project(b:&mut Board)->Vec<String> {
    let inputs:std::collections::BTreeMap<_,_>=b.model.local_analysis.iter()
        .filter(|(_,v)|visible(b,v,now())).map(|(k,v)|(*k,v.text.0.clone())).collect();
    let mut labels=Vec::new();
    for m in &mut b.agent.messages {
        if let Some(text)=b.model.chat_replies.get(&m.number).and_then(|chat|inputs.get(chat)) {
            m.question=text.clone();labels.push(format!("agent-{}-q",m.number));
        }
    }
    if !b.model.question.is_empty() {
        if let Some(text)=inputs.get(&b.model.chat_id) {b.model.question=text.clone();labels.push("asking".into());}
    }
    labels
}

#[cfg(test)]
mod tests {
 use super::*;
 const ID:&str="APP-42";
 fn board()->Board {
  let t=now(); let mut b=Board::default();
  b.config.onboarded=true;b.model.enabled=true;b.model.company=true;b.model.cloud_chat=true;
  b.model.analysis_engine="opencode".into();b.config.jira="company".into();b.jira_at=t;
  b.assignments=Some(serde_json::from_value(json!({"state":"ready","at":t,"count":1})).unwrap());
  b.cases.insert(ID.into(),Case{id:ID.into(),assignee:"demo".into(),title:"服務延遲".into(),service:"catalog".into(),opened:t,updated:t,source_version:t.to_string(),signal:Some(crate::unified::Signal{origin:"Jira".into(),owner:ID.into(),symptom:String::new()}),..Default::default()});b
 }
 #[test]
 fn local_analysis_concepts_are_memory_only_and_generic_entry_stays_strict(){
  for term in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
   let mut b=board();let old=b.clone();
   assert!(dispatch::submit(&mut b,term,now()).is_err());assert!(b==old);
   dispatch::submit_case(&mut b,ID,term,now()).unwrap();
   assert_eq!(for_prompt(&b,ID,b.model.chat_id).unwrap().unwrap().as_str(),term);
   let bytes=serde_json::to_string(&b).unwrap();assert!(!bytes.contains(term));
   assert!(bytes.contains("本機暫存分析問題"));
   let loaded:Board=serde_json::from_str(&bytes).unwrap();assert!(loaded.model.local_analysis.is_empty());
   let original=b.clone();let view=progress::with_question_links(b.clone(),None);
   assert_eq!(view.model.question,term);assert!(b==original);
   assert!(for_prompt(&b,"APP-83",b.model.chat_id).is_err());
   for mutation in ["generation","company","source","reset","disabled","assignee"] {
    let mut stale=b.clone();match mutation {
     "generation"=>stale.cases.get_mut(ID).unwrap().sessions.get_mut("standard").unwrap().generation+=1,
     "company"=>stale.model.company=false,
     "source"=>stale.cases.get_mut(ID).unwrap().source_version.push('x'),
     "reset"=>stale.model.reset_at+=1,
     "disabled"=>stale.model.enabled=false,
     _=>stale.cases.get_mut(ID).unwrap().assignee="someone-else".into(),
    }
    assert!(for_prompt(&stale,ID,stale.model.chat_id).is_err(),"{mutation}");
   }
  }
 }
 #[test]
 fn local_analysis_scoped_retry_retains_authority_and_single_use(){
  for term in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
   let t=now();let mut b=board();dispatch::submit_case(&mut b,ID,"請核對目前狀態",t).unwrap();
   let job=next(&b,t).unwrap();assert!(claim(&mut b,&job).unwrap());finish(&mut b,&job,None,t);
   let number=b.agent.messages.last().unwrap().number.to_string();
   assert_eq!(b.agent.messages.last().unwrap().retry.as_ref().unwrap().scope.as_deref(),Some(ID));
   let before=b.clone();assert!(dispatch::submit_retry(&mut b,&number,"token=a",t).is_err());assert!(b==before);
   dispatch::submit_retry(&mut b,&number,term,t).unwrap();
   assert_eq!(for_prompt(&b,ID,b.model.chat_id).unwrap().unwrap().as_str(),term);
   assert!(dispatch::submit_retry(&mut b,&number,term,t).is_err());
   assert!(b.agent.messages.last().unwrap().question.contains("請核對目前狀態"));
   assert!(!serde_json::to_string(&b).unwrap().contains(term));
  }
 }
 #[test]
 fn explicit_analysis_action_only_binds_one_authorized_case() {
  for term in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
   let mut b=board();let q=format!("請分析 {ID} 延遲原因及影響；{term}");
   dispatch::submit_analysis(&mut b,&q,now()).unwrap();
   assert_eq!(for_prompt(&b,ID,b.model.chat_id).unwrap().unwrap().as_str(),q);
   assert!(!serde_json::to_string(&b).unwrap().contains(term));
  }
  for q in ["APP-83 token 更新失敗","APP-42 APP-83 token 更新失敗","APP-42 token=a","APP-42 authorization: Bearer a","APP-42 token 機密短語","APP-42 token 更新失敗。user@example.invalid",r"APP-42 \u0074oken=a"] {
   let mut b=board();let old=b.clone();assert!(dispatch::submit_analysis(&mut b,q,now()).is_err());assert!(b==old);
  }
  let mut b=board();let mut old=b.clone();
  dispatch::submit_analysis(&mut b,"工作總覽",now()).unwrap();
  dispatch::submit(&mut old,"工作總覽",now()).unwrap();assert!(b==old);
 }
 #[test]
 fn local_analysis_values_unknown_encodings_and_scope_reject_atomically(){
  for raw in ["token=a","token abc","token 機密短語","secret 私人片語","api_key 範例代碼","credential=正常","authorization: Bearer a","Bearer a","token 更新失敗。glpat-syntheticValue","token 更新失敗。user@example.invalid","%74oken=a",r"\u0074oken=a","token 更新失敗。https://user:fixture@example.invalid","token 更新失敗，值=正常","token 更新失敗=正常","token 更新失敗\u{0001}","to\u{200b}ken 更新失敗","APP-83 token 更新失敗"] {
   if raw=="credential=正常" {
    // Existing strict entry accepts this synthetic value. This candidate does
    // not change that shared boundary; the new typed channel must reject it.
    assert!(check_text(raw).is_ok());assert!(Text::parse(raw).is_err());continue;
   }
   let mut b=board();let before=b.clone();assert!(dispatch::submit_case(&mut b,ID,raw,now()).is_err(),"unexpected acceptance: {raw}");assert!(b==before);
  }
 }
}
