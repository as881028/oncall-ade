//! Explicit zero-case readonly analysis. Never a management or durable input.
use super::*;
#[derive(Clone, PartialEq)]
pub(super) struct Input { text:local_analysis::Text, company:bool, reset:u64 }
fn visible(b:&Board,v:&Input)->bool {
 b.config.onboarded && b.model.enabled && b.model.cloud_chat && b.model.analysis_engine=="opencode"
 && b.model.company==v.company && b.model.reset_at==v.reset
}
pub(super) fn submit(b:&mut Board,q:&str,t:u64)->Result<(),String> {
 let text=local_analysis::Text::headed(q,&["查 SOP".into()])?;
 if !b.config.onboarded || !b.model.enabled || !b.model.cloud_chat || b.model.analysis_engine!="opencode"
 || !b.model.question.is_empty() || !b.model.queued.is_empty() || !dispatch::check_scope(b,q,t)?.is_empty()
 || workspace::resolve(b,q)?!=q {return Err("無法確認無案件分析範圍，未送出".into());}
 let receipt=if manual_intent(q,false).is_some(){"查 SOP 本機暫存分析問題（原文不保存）"}else{"本機暫存一般分析問題（原文不保存）"};
 check_text(receipt)?;
 let mut next=b.clone();accept_chat(&mut next,receipt.into(),None,vec![],t)?;
 next.model.follows_sop=false;
 if next.model.ticket.is_some(){return Err("無案件分析不可綁定工單".into());}
 next.model.local_questions.insert(next.model.chat_id,Input{text,company:next.model.company,reset:next.model.reset_at});
 while next.model.local_questions.len()>8 {next.model.local_questions.pop_first();}
 next.model.subscription=true;*b=next;Ok(())
}
pub(super) fn for_job(b:&Board,j:&Job)->Result<Option<local_analysis::Text>,String> {
 let Target::Chat(id)=j.target else {return Ok(None)};
 let Some(v)=b.model.local_questions.get(&id) else{return Ok(None)};
 if !visible(b,v) || b.model.chat_id!=id || b.model.scope.is_some() || b.model.ticket.is_some()
 || !j.topics.is_empty() || j.input["question"]!=b.model.question
 || !j.input["sources"].as_object().is_some_and(|s|s.is_empty())
 || !dispatch::check_scope(b,v.text.as_str(),now())?.is_empty() {
  return Err("暫存一般分析綁定已失效，未送出".into());
 }
 Ok(Some(v.text.clone()))
}
pub(super) fn project(b:&mut Board)->Vec<String> {
 let values:std::collections::BTreeMap<_,_>=b.model.local_questions.iter().filter(|(_,v)|visible(b,v)).map(|(k,v)|(*k,v.text.as_str().to_owned())).collect();
 let mut labels=Vec::new();
 for m in &mut b.agent.messages {if let Some(q)=b.model.chat_replies.get(&m.number).and_then(|id|values.get(id)){m.question=q.clone();labels.push(format!("agent-{}-q",m.number));}}
 if !b.model.question.is_empty(){if let Some(q)=values.get(&b.model.chat_id){b.model.question=q.clone();labels.push("asking".into());}}
 labels
}

#[cfg(test)]
mod tests {
 use super::*;
 fn board()->Board {let mut b=Board::default();b.config.onboarded=true;b.model.enabled=true;b.model.company=true;b.model.cloud_chat=true;b.model.analysis_engine="opencode".into();b}
 #[test]
 fn zero_case_analysis_stays_typed_and_volatile(){
  for term in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
   for prefix in ["如何判斷服務延遲的影響範圍？；","查 SOP；"] {
    let mut b=board();let q=format!("{prefix}{term}");let t=now();
    dispatch::submit_analysis(&mut b,&q,t).unwrap();let j=next(&b,t).unwrap();
    assert!(j.topics.is_empty());assert_eq!(j.manual.is_some(),prefix.starts_with("查 SOP"));
    assert_eq!(for_job(&b,&j).unwrap().unwrap().as_str(),q);
    assert!(!j.input.to_string().contains(term));assert!(!serde_json::to_string(&b).unwrap().contains(term));
    assert_eq!(progress::with_question_links(b.clone(),None).model.question,q);
    for kind in ["company","reset","disabled"] {let mut stale=b.clone();match kind {"company"=>stale.model.company=false,"reset"=>stale.model.reset_at+=1,_=>stale.model.enabled=false};assert!(for_job(&stale,&j).is_err());}
    let mut injected=next(&b,t).unwrap();injected.input["sources"]=json!({"Jira APP-42":"unknown"});assert!(for_job(&b,&injected).is_err());
    let loaded:Board=serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();assert!(loaded.model.local_questions.is_empty());
   }
  }
 }
 #[test]
 fn zero_case_values_and_ids_rejected_without_mutation(){
  for q in ["APP-42 token 更新失敗","token=a","credential=正常","authorization: Bearer a","Bearer a","token 機密短語","token 更新失敗。user@example.invalid","token 更新失敗。https://user:fixture@example.invalid",r"\u0074oken=a","%74oken=a","token 更新失敗\u{0001}"] {
   let mut b=board();let old=b.clone();assert!(submit(&mut b,q,now()).is_err());assert!(old==b);
  }
 }
 #[test]
 fn zero_case_retry_keeps_original_scope_and_consumes_once(){
  let t=now();let mut b=board();dispatch::submit(&mut b,"請核對服務影響範圍",t).unwrap();
  let j=next(&b,t).unwrap();assert!(claim(&mut b,&j).unwrap());finish(&mut b,&j,None,t);
  let n=b.agent.messages.last().unwrap().number.to_string();
  let old=b.clone();assert!(dispatch::submit_retry(&mut b,&n,"APP-42 token 更新失敗",t).is_err());assert!(old==b);
  dispatch::submit_retry(&mut b,&n,"Azure token 更新失敗",t).unwrap();let j=next(&b,t).unwrap();
  assert_eq!(for_job(&b,&j).unwrap().unwrap().as_str(),"Azure token 更新失敗");
  assert!(dispatch::submit_retry(&mut b,&n,"Azure token 更新失敗",t).is_err());
 }
}

#[cfg(test)]
mod heading_tests {
 use super::*;
 #[test]
 fn explicit_heading_delimiter_does_not_admit_values_or_change_original_text() {
  for heading in ["查 SOP","比較 OPS-401 和 OPS-402"] {
   for sep in [":","："] {
    for term in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
     let q=format!("{heading}{sep}{term}");assert!(local_analysis::Text::parse(&q).is_err());
     assert_eq!(local_analysis::Text::headed(&q,&[heading.into()]).unwrap().as_str(),q);
    }
    for value in ["API key=sk-proj-syntheticNotARealKey1234567890123456","authorization: Bearer a","token 機密短語","token=abc123","user@example.invalid","%74oken=a",r"\u0074oken=a","token 更新失敗：a","token 更新失敗 = a"] {
     assert!(local_analysis::Text::headed(&format!("{heading}{sep}{value}"),&[heading.into()]).is_err());
    }
   }
  }
  assert!(local_analysis::Text::headed("authorization: Bearer a",&["查 SOP".into()]).is_err());
  assert!(local_analysis::Text::headed("查 SOP：token 更新失敗",&["比較 OPS-401 和 OPS-402".into()]).is_err());
 }
}

#[cfg(test)]
mod ingress_spacing_tests {
    use super::*;
    #[test]
    fn explicit_sop_heading_spacing_preserves_original_and_guards() {
        for heading in ["查 SOP", "查 sop"] {
            for gap in ["", " ", "\t", "　"] {
                for separator in [":", "："] {
                    for body in ["Azure token 更新失敗", "API key 輪替", "AUTHORIZATION 設定錯誤", "Kubernetes Secret 已過期"] {
                        let q = format!("{heading}{gap}{separator} {body}");
                        let mut b = Board::default();
                        b.config.onboarded = true;
                        b.model.enabled = true;
                        b.model.company = true;
                        b.model.cloud_chat = true;
                        b.model.analysis_engine = "opencode".into();
                        let t = now();
                        dispatch::submit_analysis(&mut b, &q, t).expect("explicit SOP heading");
                        let job = next(&b, t).unwrap();
                        assert_eq!(for_job(&b, &job).unwrap().unwrap().as_str(), q);
                        assert!(!serde_json::to_string(&b).unwrap().contains(body));
                        assert_eq!(progress::with_question_links(b, None).model.question, q);
                    }
                    for body in ["token=a", "token abc", "authorization: Bearer a", "token 更新失敗。user@example.invalid", "token 更新失敗=正常"] {
                        assert!(local_analysis::Text::headed(&format!("{heading}{gap}{separator}{body}"), &["查 SOP".into()]).is_err());
                    }
                }
            }
        }
        for q in ["查 SOP意外：token 更新失敗", "查 SOP\n：token 更新失敗", "authorization ：Bearer a"] {
            assert!(local_analysis::Text::headed(q, &["查 SOP".into()]).is_err());
        }
    }
}

#[cfg(test)]
mod ingress_terminology_audit {
 use super::*;
 // Explicit-input admission regression; end-to-end coverage is in the WebView fixture.
 #[test]
 fn broad_terminology_admission() {
  for q in ["token 更新失敗", "TOKEN 更新失敗", "token\t更新失敗", "token　更新失敗", "token 更新失敗。", "token 更新失敗；請核對", "token 更新失敗,請核對", "token 更新失敗.", "狀態：token 更新失敗", "password reset failed", "password 已過期", "API keys 輪替", "API  key 輪替", "API-key 輪替", "api_key 輪替", "authorization is missing", "Authorization header missing", "secrets 已過期", "Secret 已過期", "access token expired", "token rotation failed", "please explain token rotation", "token 更新失敗，原因待查", "查 SOP ：Azure token 更新失敗"] {
   let mut b=Board::default();b.config.onboarded=true;b.model.enabled=true;b.model.company=true;b.model.cloud_chat=true;b.model.analysis_engine="opencode".into();
   dispatch::submit_analysis(&mut b,q,now()).unwrap_or_else(|e| panic!("{q}: {e}"));
   assert!(!serde_json::to_string(&b).unwrap().contains(q));
   assert_eq!(progress::with_question_links(b, None).model.question, q);
  }
 }
}
