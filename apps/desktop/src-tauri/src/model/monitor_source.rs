//! A typed snapshot of one current Kuma observation, never arbitrary source text.
use super::*;
#[derive(Clone)]
pub(crate) struct Snapshot {
    input: Value,
    name: String,
    lines: Vec<String>,
}
impl Snapshot {
    pub(crate) fn validate_body(&self, body: &Value) -> Result<(), String> {
        let expected = json!({"kind":self.input["kind"],"worker":self.input["worker"],"question":self.input["question"],"sources":self.input["sources"],"context":self.input["context"],"links":self.input["links"]});
        if body != &expected {
            return Err("監控快照已失效，未送出".into());
        }
        let mut checked = body.clone();
        for value in checked["sources"]
            .as_object_mut()
            .ok_or("監控格式無效")?
            .values_mut()
        {
            *value = json!(value
                .as_str()
                .ok_or("監控格式無效")?
                .replace(&self.name, "已核對監控"));
        }
        checked["context"] = json!(checked["context"]
            .as_str()
            .ok_or("監控格式無效")?
            .replace(&self.name, "已核對監控"));
        validate(&checked)
    }
    pub(crate) fn matches_quote(&self, quote: &str) -> bool {
        !quote.is_empty()
            && quote.len() <= 1024
            && quote.contains(&self.name)
            && self.lines.iter().any(|line| line.contains(quote))
    }
}
pub(super) fn for_job(b: &Board, j: &Job, t: u64) -> Result<Option<Snapshot>, String> {
    let Target::Case(id, round, generation) = &j.target else {
        return Ok(None);
    };
    let Some(c) = b.cases.get(id).filter(|c| c.alert) else {
        return Ok(None);
    };
    let strict = {
        let _mute = crate::diagnostics::Mute::new();
        validate(&json!({"sources":j.input["sources"],"context":j.input["context"]})).is_ok()
    };
    if strict {
        return Ok(None);
    }
    let invalid = "監控來源或世代無法確認，未送出";
    let k = b.kuma.as_ref().ok_or(invalid)?;
    let name = k.validated_name(c).ok_or(invalid)?;
    if b.unified
        || b.unknown
        || !b.monitor_error.is_empty()
        || !k.fresh(b.sample, t)
        || c.closed
        || j.topics != [id.clone()]
        || c.title != format!("{name} · 探測異常")
        || !c
            .sessions
            .get(round)
            .is_some_and(|s| s.generation == *generation && s.state == "running")
    {
        return Err(invalid.into());
    }
    let (key, value) = crate::unified::evidence(b, c);
    let sources = json!({key.clone():short(&value,320)});
    if j.input["kind"] != "alert"
        || j.input["worker"] != "monitor"
        || j.input["sources"] != sources
        || j.input["context"] != short(&card(c, c.sessions[round].started), 398)
        || j.input["links"] != json!([])
    {
        return Err(invalid.into());
    }
    let snapshot = Snapshot {
        input: j.input.clone(),
        name,
        lines: vec![format!("{key} · {}", short(&value, 320))],
    };
    let body = json!({"kind":j.input["kind"],"worker":j.input["worker"],"question":j.input["question"],"sources":j.input["sources"],"context":j.input["context"],"links":j.input["links"]});
    snapshot.validate_body(&body)?;
    Ok(Some(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn board(name: &str) -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = true;
        b.model.enabled = true;
        b.model.cloud_chat = true;
        b.model.company = true;
        b.model.analysis_engine = "opencode".into();
        b.kuma = Some(
            serde_json::from_value(json!({"interval":30,"monitors":{},"sequence":0})).unwrap(),
        );
        crate::kuma::apply(
            &mut b,
            Some([(7, (name.into(), Some(false)))].into_iter().collect()),
            now(),
        );
        b
    }
    #[test]
    fn monitoring_snapshot_is_exact_fresh_and_does_not_authorize_other_text() {
        for term in [
            "Azure token 更新失敗",
            "API key 輪替",
            "authorization 設定錯誤",
            "Kubernetes Secret 已過期",
        ] {
            let b = board(term);
            let t = now();
            let j = next(&b, t).unwrap();
            let v = for_job(&b, &j, t).unwrap().unwrap();
            assert!(v.matches_quote(term));
            assert!(!v.matches_quote("改寫的內容"));
            assert!(!v.matches_quote("token=a"));
            for kind in ["generation", "closed", "unknown", "old", "changed"] {
                let mut bad = b.clone();
                match kind {
                    "generation" => {
                        bad.cases
                            .get_mut("KUMA-1")
                            .unwrap()
                            .sessions
                            .get_mut("standard")
                            .unwrap()
                            .generation += 1
                    }
                    "closed" => bad.cases.get_mut("KUMA-1").unwrap().closed = true,
                    "unknown" => bad.unknown = true,
                    "old" => bad.sample = 1,
                    _ => bad.cases.get_mut("KUMA-1").unwrap().title = "other".into(),
                };
                assert!(for_job(&bad, &j, t).is_err(), "{kind}");
            }
            let mut wrong = next(&b, t).unwrap();
            wrong.input["sources"]["foreign"] = json!("token=a");
            assert!(for_job(&b, &wrong, t).is_err());
            wrong = next(&b, t).unwrap();
            wrong.input["context"] = json!("token=a");
            assert!(for_job(&b, &wrong, t).is_err());
        }
    }
    #[test]
    fn monitor_values_and_opaque_names_do_not_get_snapshot_capability() {
        for name in [
            "OPS-499 token 更新失敗",
            "token=a",
            "token abc",
            "token 機密短語",
            "authorization: Bearer a",
            "API key 輪替，值=短值",
            "user@example.invalid",
            "%74oken=a",
            r"\u0074oken=a",
        ] {
            let b = board(name);
            let j = next(&b, now()).unwrap();
            assert!(for_job(&b, &j, now()).is_err());
        }
    }
}
