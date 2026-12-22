//! Fixed synthetic policy parity; diagnostics must never change admission.
use super::*;
fn samples() -> Vec<String> {
    let mut samples = vec![
        "服務狀態正常",
        "token 已過期",
        "token 更新失敗",
        "token abc",
        "token=fixture",
        "authorization: Bearer a",
        "password 私人片語",
        "user@example.invalid",
        "0912-345-678",
        "%74oken=fixture",
        r"\u0074oken=fixture",
        "glpat-syntheticValue",
        "eyJhbGciOiJub25lIn0.synthetic.signature",
        "token 更新失敗。user@example.invalid",
        "token 更新失敗。glpat-syntheticValue",
        "token 更新失敗。%74oken=fixture",
        "https://example.invalid/help",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect::<Vec<_>>();
    for term in [
        "OAuth access token 自動更新失敗",
        "database password 輪替作業需要核對",
        "Authorization header 設定需要檢查",
        "Kubernetes Secret 掛載更新未生效",
        "API key 到期通知未觸發",
    ] {
        samples.push(term.into());
        samples.push(format!("ENTRY分析：核對「{term}」的變更時序"));
        samples.push(format!(
            "ENTRY分析：核對「{term}」的變更時序；依手冊先核對變更時序"
        ));
    }
    samples
}
#[test]
fn diagnostics_policy_parity() {
    let _lock = crate::diagnostics::TEST_LOCK.lock().unwrap();
    let actual: Vec<_> = samples()
        .iter()
        .map(|s| {
            [
                check_text(s).is_ok(),
                check_history_summary(s).is_ok(),
                check_reference_prose(s).is_ok(),
            ]
        })
        .collect();
    let expected = vec![[true; 3]; samples().len()];
    assert_eq!(actual, expected);
    crate::diagnostics::safe_diagnostics(Some(true));
    let run = crate::diagnostics::Run::new();
    let _context = run.context();
    let _field = crate::diagnostics::Field::root(crate::diagnostics::Stage::Output, "output");
    let with_diagnostics: Vec<_> = samples()
        .iter()
        .map(|s| {
            [
                check_text(s).is_ok(),
                check_history_summary(s).is_ok(),
                check_reference_prose(s).is_ok(),
            ]
        })
        .collect();
    assert_eq!(with_diagnostics, expected);
    crate::diagnostics::safe_diagnostics(Some(false));
}

#[test]
fn all_text_is_content_even_when_not_a_recognized_sentence() {
    for s in samples().into_iter().chain(
        [
            "password reset",
            "password expiry 檢查",
            "detect secret stage",
            "請從 Vault 取得 token",
            "component@-latest",
            "請核對 1700000000000",
            "查閱 https://example.invalid/docs",
            "tokenizer-v1",
            "TOKEN-123",
            "  原樣\t保留 **符號**\r\n<行尾>  ",
        ]
        .map(String::from),
    ) {
        check_text(&s).unwrap();
        assert!(validate(&serde_json::json!({ "field": [s] })).is_ok());
        assert!(check_history_summary(&s).is_ok());
    }
}

#[test]
fn shape_limits_do_not_depend_on_field_names_or_vocabulary() {
    let text = "a".repeat(4096);
    check_text(&text).unwrap();
    assert!(check_text(&(text.clone() + "x")).is_err());
    assert!(check_reference_prose(&text.repeat(8)).is_ok());
    assert!(check_reference_prose(&(text.repeat(8) + "x")).is_err());
    for c in ['\0', '\u{b}', '\u{1f}', '\u{7f}', '\u{9f}'] {
        assert!(check_text(&format!("a{c}b")).is_err());
    }
    let mut v = serde_json::json!({"password":"\t = # @ \r\n","token":99_999_999_999u64});
    for _ in 0..11 {
        v = serde_json::json!([v]);
    }
    assert!(validate(&v).is_ok());
    assert!(validate(&serde_json::json!([v])).is_err());
    assert!(validate(&serde_json::json!(100_000_000_000u64)).is_err());
}
