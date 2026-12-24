//! Kuma source ownership depends on the current observation and generation.
use super::*;

pub(super) fn validate_job(b: &Board, j: &Job, t: u64) -> Result<(), String> {
    let Target::Case(id, round, generation) = &j.target else {
        return Ok(());
    };
    let Some(c) = b.cases.get(id).filter(|c| c.alert) else {
        return Ok(());
    };
    let invalid = "監控來源或世代無法確認，未送出";
    let k = b.kuma.as_ref().ok_or(invalid)?;
    let name = k.validated_name(c).ok_or(invalid)?;
    let session = c.sessions.get(round).ok_or(invalid)?;
    if b.unknown
        || !b.monitor_error.is_empty()
        || !k.fresh(b.sample, t)
        || c.closed
        || c.title != format!("{name} · 探測異常")
        || session.generation != *generation
        || session.state != "running"
        || j.input["kind"] != "alert"
        || j.input["worker"] != "monitor"
        || j.input["question"] != session.question
    {
        return Err(invalid.into());
    }
    let (key, value) = crate::unified::evidence(b, c);
    if j.input["sources"][&key] != short(&value, 320)
        || (!b.unified
            && (j.topics.as_slice() != [id.as_str()]
                || j.input["sources"].as_object().is_none_or(|s| s.len() != 1)
                || j.input["context"] != short(&card(c, session.started), 398)
                || j.input["links"] != json!([])))
    {
        return Err(invalid.into());
    }
    Ok(())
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
    fn monitoring_readings_use_exact_fresh_source_and_generation() {
        for term in [
            "Azure token 更新失敗",
            "API key 輪替",
            "authorization 設定錯誤",
            "Kubernetes Secret 已過期",
            "OAuth access token 自動更新失敗",
            "database password 輪替作業需要核對",
            "Authorization header 設定需要檢查",
            "Kubernetes Secret 掛載更新未生效",
            "API key 到期通知未觸發",
            "API keys 批次撤銷作業已完成",
            "access tokens 手動重設後需要確認",
            "Secret 注入設定仍未套用",
        ] {
            let b = board(term);
            let t = now();
            let j = next(&b, t).unwrap();
            validate_job(&b, &j, t).unwrap();
            assert!(j.input["sources"]
                .as_object()
                .unwrap()
                .values()
                .any(|v| v.as_str().unwrap().contains(term)));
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
                assert!(validate_job(&bad, &j, t).is_err(), "{kind}");
            }
            let mut wrong = next(&b, t).unwrap();
            wrong.input["sources"]["foreign"] = json!("token=a");
            assert!(validate_job(&b, &wrong, t).is_err());
            wrong = next(&b, t).unwrap();
            wrong.input["context"] = json!("token=a");
            assert!(validate_job(&b, &wrong, t).is_err());
        }
    }
    #[test]
    fn monitor_fields_preserve_original_text_and_reject_other_tickets() {
        for name in [
            "token=a",
            "token abc",
            "token 機密短語",
            "authorization: Bearer a",
            "API key 輪替，值=短值",
            "user@example.invalid",
            "%74oken=a",
            r"\u0074oken=a",
            "credential=synthetic",
            "OAuth access token 自動更新失敗=synthetic",
            "password 輪替作業需要核對，值=synthetic",
            "Secret 掛載更新未生效 synthetic",
            "API key 到期通知未觸發：synthetic",
        ] {
            let b = board(name);
            let j = next(&b, now()).unwrap();
            validate_job(&b, &j, now()).unwrap();
            assert!(j.input["sources"]
                .as_object()
                .unwrap()
                .values()
                .any(|v| v.as_str().unwrap().contains(name)));
        }
        let name = "OPS-499 token 更新失敗";
        let b = board(name);
        let job = next(&b, now()).unwrap();
        validate_job(&b, &job, now()).unwrap();
        assert!(job.input["sources"].to_string().contains(name));
        assert_eq!(job.topics, ["KUMA-1"]);
    }
}
