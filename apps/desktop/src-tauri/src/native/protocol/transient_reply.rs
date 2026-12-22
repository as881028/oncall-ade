//! A bounded display-only model narrative. No Serialize/Deserialize and no
//! conversion to VerifiedQuote, source evidence, continuation or writeback.
#[derive(Clone, PartialEq)]
pub(crate) struct Narrative {
    lifetime: Option<crate::native::reply_lifetime::Lease>,
    reference: Option<crate::native::source_reply::QualifiedReply>,
    cited_pair: bool,
    answer: String,
    gaps: Vec<String>,
    next: String,
}
impl Narrative {
    pub(super) fn new(answer: &str, gaps: &[String], next: &str) -> Option<Self> {
        if answer.trim().is_empty()
            || gaps.len() > 18
            || answer.len() + next.len() + gaps.iter().map(String::len).sum::<usize>() > 8192
            || !std::iter::once(answer)
                .chain(gaps.iter().map(String::as_str))
                .chain([next])
                .all(super::verified_quote::transient_field)
        {
            return None;
        }
        Some(Self {
            lifetime: None,
            reference: None,
            cited_pair: false,
            answer: answer.into(),
            gaps: gaps.to_vec(),
            next: next.into(),
        })
    }
    // The comparison can label its own readings only when the checked
    // citations include both source values. Retain no model text as proof.
    pub(super) fn check_pair(&mut self, sources: &[String], quotes: &[String]) {
        self.cited_pair = sources.len() == 2 && sources.iter().all(|line| {
            line.split_once(" · ").is_some_and(|(_, value)| {
                let expected = super::observations::normalize(value);
                !expected.is_empty() && quotes.contains(&expected)
            })
        });
    }
    pub(crate) fn cited_pair(&self) -> bool {
        self.cited_pair
    }
    pub(super) fn bind(&mut self, lease: crate::native::reply_lifetime::Lease) {
        self.lifetime = Some(lease);
    }
    // Retention only, after existing source, content and request-scope checks.
    // The private qualification must match every field and the current case.
    pub(super) fn retain_reference(
        turn: &mut crate::native::Turn,
        ticket: Option<&str>,
        lease: Option<crate::native::reply_lifetime::Lease>,
    ) -> super::Result<()> {
        let Some(q) = turn.source_reply.as_ref().filter(|q| q.is_reference()) else {
            return Ok(());
        };
        let gap = turn.gaps.join("\n");
        if turn.transient_reply.is_some()
            || !turn.proofs.is_empty()
            || !ticket.is_some_and(|id| q.reference_for(id,
                [&turn.conclusion, &gap, &turn.next], &turn.evidence))
        {
            return Err(super::Stop(super::CHANGED.into()));
        }
        let lease = lease.filter(|v| v.current())
            .ok_or_else(|| super::Stop(super::CHANGED.into()))?;
        let narrative = Self {
            lifetime: Some(lease),
            reference: turn.source_reply.take(),
            cited_pair: false,
            answer: std::mem::replace(&mut turn.conclusion,
                "本機暫存分析回覆，未採用為證據".into()),
            gaps: std::mem::take(&mut turn.gaps),
            next: std::mem::take(&mut turn.next),
        };
        turn.transient_reply = Some(narrative);
        Ok(())
    }
    pub(crate) fn reference_for(&self, id: &str) -> bool {
        self.reference.as_ref().is_some_and(|q| q.reference_for(id,
            [&self.answer, &self.gaps.join("\n"), &self.next], &[]))
    }
    pub(crate) fn is_reference(&self) -> bool {
        self.reference.is_some()
    }
    pub(crate) fn revoke(&self) {
        if let Some(lease) = &self.lifetime {
            lease.revoke();
        }
    }
    pub(crate) fn current(&self) -> bool {
        self.lifetime.as_ref().is_some_and(|v| v.current())
    }
    pub(crate) fn render(&self) -> String {
        let mut text = format!(
            "本機暫存分析｜尚未驗證，非本案證據；原文不保存、不匯出或寫回。\n{}",
            self.answer
        );
        for gap in &self.gaps {
            if !gap.is_empty() {
                text.push_str(&format!("\n待確認事項　{gap}"));
            }
        }
        if !self.next.is_empty() {
            text.push_str(&format!("\n建議下一步　{}", self.next));
        }
        text
    }
}

#[cfg(test)]
impl Narrative {
    pub(crate) fn reference_fixture(id: &str, answer: &str) -> Option<Self> {
        Self::fixture(answer).map(|mut n| {
            n.reference = Some(crate::native::source_reply::QualifiedReply::reference(
                id, [&n.answer, &n.gaps.join("\n"), &n.next]));
            n
        })
    }
    pub(crate) fn fixture(answer: &str) -> Option<Self> {
        Self::new(answer, &[], "核對部署時間").map(|mut n| {
            n.bind(crate::native::reply_lifetime::Lease::fixture());
            n
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::protocol::{Answer, History};
    fn response(text: &str) -> Answer<'static> {
        Answer{inputs:vec![],outputs:vec![],text:serde_json::json!({"conclusion":text,"evidence":["未取得的引文"],"next":"核對部署時間"}).to_string(),model:"fixture/model".into(),agent:"watcher".into(),tools:vec![],failed:false,history:History::None,reference_summaries:vec![],reference_notes:vec![]}
    }
    const TEXT: &str = "ENTRY分析：核對「OAuth access token 自動更新失敗」的變更時序";
    #[test]
    fn comparison_needs_both_checked_source_values() {
        let mut n = Narrative::fixture(TEXT).unwrap();
        let lines = ["Jira OPS-401 · 讀值甲".into(), "Jira OPS-402 · 讀值乙".into()];
        n.check_pair(&lines, &["讀值甲".into(), "讀值乙".into()]);
        assert!(n.cited_pair());
        for quotes in [vec![], vec!["讀值甲".into()], vec!["讀值甲".into(), "改寫乙".into()]] {
            n.check_pair(&lines, &quotes);
            assert!(!n.cited_pair());
        }
    }
    #[test]
    fn qualified_history_retention_requires_exact_case_fields_and_live_lease() {
        use super::super::reference_tests::{check, receipt};
        let turn = check(&receipt("desk_search", serde_json::json!({"keywords":"maintenance"}),
            serde_json::json!({"results":[{"key":"ARCH-901","summary":"OAuth access token 自動更新失敗。前例回饋記錄"}]}),
            true, serde_json::json!({"conclusion":TEXT,"evidence":["待確認版本"],"next":"核對部署時間"})),
            Some("OPS-401")).unwrap();
        assert!(turn.source_reply.as_ref().unwrap().is_reference());
        for kind in 0..5 {
            let mut bad = turn.clone();
            let lease = crate::native::reply_lifetime::Lease::fixture();
            if kind == 2 { bad.conclusion.push_str(" changed"); }
            if kind == 3 { bad.evidence.push("unmatched".into()); }
            if kind == 4 { lease.revoke(); }
            let before = serde_json::to_string(&bad).unwrap();
            assert!(Narrative::retain_reference(&mut bad,
                Some(if kind == 0 { "OPS-402" } else { "OPS-401" }),
                if kind == 1 { None } else { Some(lease) }).is_err());
            assert_eq!(serde_json::to_string(&bad).unwrap(), before);
            assert!(bad.transient_reply.is_none());
        }
        let mut kept = turn;
        Narrative::retain_reference(&mut kept, Some("OPS-401"),
            Some(crate::native::reply_lifetime::Lease::fixture())).unwrap();
        let n = kept.transient_reply.as_ref().unwrap();
        assert!(n.current() && n.reference_for("OPS-401"));
        assert!(!n.reference_for("OPS-402"));
        assert!(n.render().contains(TEXT) && n.render().contains("只供參考"));
        assert!(kept.evidence.is_empty() && kept.proofs.is_empty() && kept.source_reply.is_none());
        let serialized = serde_json::to_string(&kept).unwrap();
        assert!(!serialized.contains(TEXT) && !serialized.contains("transient_reply"));
        let restored: crate::native::Turn = serde_json::from_str(&serialized).unwrap();
        assert!(restored.transient_reply.is_none() && restored.source_reply.is_none());
        n.revoke();
        assert!(!n.current());
    }
    #[test]
    fn transient_permission_never_creates_evidence_or_serialized_narrative() {
        assert!(response(TEXT)
            .scoped_turn_with_snapshot("正常", 1, Some(&[]), None, &|_| true, None, false)
            .is_err());
        let turn = response(TEXT)
            .scoped_turn_with_snapshot("正常", 1, Some(&[]), None, &|_| true, None, true)
            .unwrap();
        assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
        assert!(turn
            .transient_reply
            .as_ref()
            .unwrap()
            .render()
            .contains(TEXT));
        let value = serde_json::to_value(&turn).unwrap();
        assert!(!value.to_string().contains(TEXT) && value.get("transient_reply").is_none());
        let mut forged = value;
        forged["transient_reply"] = serde_json::json!({"answer":TEXT});
        let loaded: crate::native::Turn = serde_json::from_value(forged).unwrap();
        assert!(loaded.transient_reply.is_none());
    }
    #[test]
    fn scope_reference_and_credential_controls_precede_transient_display() {
        assert!(response(TEXT)
            .scoped_turn_with_snapshot(
                "正常",
                1,
                Some(&[]),
                None,
                &|s| !s.contains("OAuth"),
                None,
                true
            )
            .is_err());
        let mut reference = response(TEXT);
        reference.history = History::Restricted;
        assert!(reference
            .scoped_turn_with_snapshot("正常", 1, Some(&[]), None, &|_| true, None, true)
            .unwrap()
            .transient_reply
            .is_none());
        for value in [
            "token=SYNTHETIC_VALUE",
            "token 機密短語",
            "authorization: Bearer a",
            "password 私人片語",
            "%74oken=a",
            r"\u0074oken=a",
            "glpat-syntheticValue",
            "user@example.invalid",
        ] {
            assert!(Narrative::new(value, &[], "核對").is_none());
            assert!(Narrative::new(TEXT, &[value.into()], "核對").is_none());
            assert!(Narrative::new(TEXT, &[], value).is_none());
            assert!(response(value)
                .scoped_turn_with_snapshot("正常", 1, Some(&[]), None, &|_| true, None, true)
                .is_err());
        }
        assert!(Narrative::new(&"字".repeat(4097), &[], "").is_none());
    }
}
