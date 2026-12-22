use super::*;
#[test]
fn boundary_probe_matching_does_not_preserve_concept_quote_identity() {
    for text in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
        let mut observed=observations::Observations::default();
        observed.add(&json!({"key":"OPS-401","status":text}).to_string());
        assert!(observed.matches(text));
        let display=crate::privacy::answer_text(text).unwrap();
        assert_ne!(display,text);
        assert!(!observed.matches(&display));
    }
    println!("BOUNDARY all 4 exact concept quotes match source; answer display translation changes identity (not accepted as terminology PASS)");
}
