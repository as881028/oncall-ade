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
                answer_text(s).is_ok(),
                check_reference_text(s).is_ok(),
                check_reference_prose(s).is_ok(),
            ]
        })
        .collect();
    let expected: Vec<[bool;4]> = serde_json::from_str(r#"[[true,true,true,true],[false,true,true,true],[false,true,false,true],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[true,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false],[false,false,false,false]]"#).unwrap();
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
                answer_text(s).is_ok(),
                check_reference_text(s).is_ok(),
                check_reference_prose(s).is_ok(),
            ]
        })
        .collect();
    assert_eq!(with_diagnostics, expected);
    crate::diagnostics::safe_diagnostics(Some(false));
}
