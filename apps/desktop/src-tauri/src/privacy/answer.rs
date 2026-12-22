//! Only for the display copy of an OpenCode answer, after source and scope
//! checks. Questions, raw source data, tool arguments and exports keep the
//! original privacy contract.
use super::{check_text, normalized, LazyLock, Regex, DENIED};
use crate::diagnostics::{reject, Mute, Rule};

static LINK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)https?://[^\s，。！？、；「」『』【】]+").unwrap());
static TERM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:bearer[ ]+|access[ _-])?token|secret|authorization(?: header)?|api[ _-]?key",
    )
    .unwrap()
});

// Only a complete term in prose can be translated. Never strip a label
// from a key/value pair, header, identifier or an opaque string.
static PROSE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)^(?:$|[，。！？、；,;!?]|",
        r#"\p{Han}{2,}(?:$|[，。！？、；,;!?」』”"'])|"#,
        r#"(?:(?:is|has)[ ]+)?(?:expired|invalid|missing|revoked|required)(?:$|[，。！？、；.,;!?」』”"'\s]))"#
    ))
    .unwrap()
});
// References admit only an explicit status vocabulary, not arbitrary prose
// following a sensitive term. Output's established prose policy is unchanged.
static REFERENCE_STATUS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)^(?:(?:(?:is|has)[ ]+)?(?:expired|invalid|missing|revoked|required)|",
        r#"已過期|已失效|已撤銷|不存在|未設定|缺少必要資訊)(?:$|[，。！？、；.,;!?」』”"'\s])"#
    ))
    .unwrap()
});
// The interrogative 是否 (whether) does not assign a value. PROSE must
// still match, and the full display copy must pass the shared check.
static ASSIGNMENT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:的)?(?:是(?:$|[^否])|為|等於|值|如下|內容)").unwrap());
// GitLab access credentials may also appear without a field name.
static GITLAB_CREDENTIAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"gl(?:pat|dt|rt|ft|cbt|soat|ptt)-[a-z0-9_-]+").unwrap());

// Output adoption must not translate an arbitrary Han value after a credential
// label into harmless-looking prose. Keep this separate from the shared source
// recognizer: only answer_text applies this additional adoption check.
static OUTPUT_STATUS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r#"^(?:$|[，。！？、；,;!?]|(?i:(?:(?:is|has) )?(?:expired|invalid|missing|revoked|required))[ \t]*(?:$|[，。！？、；.,;!?」』”"'])|(?:(?:是否(?:已(?:經)?)?|已|未|正在|無法|需要|重新)?"#,
        r"(?:更新|輪替|設定|配置|換發|驗證|撤銷|啟用|停用|同步|載入|讀取|寫入|部署|重啟|建立|刪除|檢查|到期|過期|失效|遺失|缺少)",
        r"(?:失敗|成功|錯誤|異常|完成|逾時|中|時間|必要資訊)?|不可用|不存在|",
        r"是否就是(?:目錄|系統|來源|設定)所記錄的(?:到期|有效)授權)",
        r#"(?:$|[，。！？、；,;!?」』”"']))"#
    )).unwrap()
});

pub(crate) fn answer_text(text: &str) -> Result<String, String> {
    if text.len() > 4096 {
        reject(Rule::P001);
        return Err(DENIED.into());
    }
    if GITLAB_CREDENTIAL.is_match(&normalized(text)) {
        super::diagnostic::reject(text, crate::diagnostics::PrivacyOrigin::CredentialFamily);
        return Err(DENIED.into());
    }
    let clean = {
        let _mute = Mute::new();
        check_text(text).is_ok()
    };
    if clean {
        return Ok(text.to_owned());
    }
    let display = LINK.replace_all(text, "〔網址已隱藏〕");
    if !display
        .replace("〔網址已隱藏〕", "")
        .chars()
        .any(char::is_alphanumeric)
    {
        reject(Rule::O001);
        return Err(DENIED.into());
    }

    let out = operational_prose(&display, true)?;
    for term in TERM.find_iter(&display) {
        let after = display[term.end()..].trim_start_matches([' ', '\t', '　']);
        if !OUTPUT_STATUS.is_match(after) {
            super::diagnostic::reject(text, crate::diagnostics::PrivacyOrigin::OutputStatus);
            return Err(DENIED.into());
        }
    }
    check_text(&out)?;
    Ok(out)
}

// Shared narrow recognition of operational status prose, never assignments.
// References use the stricter mode: a bare sensitive term is not accepted.
// This helper neither hides URLs nor removes any text except recognized terms.
pub(super) fn operational_prose(display: &str, allow_bare: bool) -> Result<String, String> {
    if GITLAB_CREDENTIAL.is_match(&normalized(display)) {
        super::diagnostic::reject(display, crate::diagnostics::PrivacyOrigin::CredentialFamily);
        return Err(DENIED.into());
    }
    let mut out = String::with_capacity(display.len());
    let mut cursor = 0;
    for term in TERM.find_iter(&display) {
        let before = display[..term.start()].chars().next_back();
        let after = display[term.end()..].trim_start_matches([' ', '\t', '　']);
        if (!allow_bare && !REFERENCE_STATUS.is_match(after))
            || before.is_some_and(|c| c.is_ascii_alphanumeric() || "_-./+=".contains(c))
            || ASSIGNMENT.is_match(after)
            || !PROSE.is_match(after)
        {
            reject(Rule::O001);
            return Err(DENIED.into());
        }
        out.push_str(&display[cursor..term.start()]);
        out.push_str(match term.as_str().to_ascii_lowercase().as_str() {
            "secret" => "機密設定",
            "authorization" => "授權",
            "authorization header" => "授權標頭",
            key if key.starts_with("api") => "API 金鑰",
            _ => "存取憑證",
        });
        cursor = term.end();
    }
    out.push_str(&display[cursor..]);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn questions_about_credentials_are_not_value_assignments() {
        for question in [
            "請核對 token 是否已到期。",
            "確認 API key 是否已經換發。",
            "請確認授權 token是否就是目錄所記錄的到期授權。",
        ] {
            let text = answer_text(question).expect("plain question");
            assert!(text.contains("是否"));
            check_text(&text).unwrap();
        }
        for restricted in [
            "token 是機密短值。",
            "token 的值是測試。",
            "token 是否為 abc123",
            "token 是否=abc123",
            "token 是 fixture",
            "token 是：測試值",
        ] {
            assert!(answer_text(restricted).is_err());
        }
    }

    #[test]
    fn ambiguous_han_values_cannot_be_adopted_by_translating_the_label() {
        for text in [
            "token 機密短語", "OPS-401 token 機密短語。", "secret 測試短值",
            "API key 私有內容", "authorization 未知短語", "token 更新失敗機密短語",
            "token 已過期。token 機密短語", "token expired SYNTHETIC_VALUE", "token 𠀀𠀁",
        ] {
            assert!(answer_text(text).is_err(), "ambiguous output must remain unadopted");
        }
    }

    #[test]
    fn ordinary_credential_discussion_is_readable_in_answers() {
        let text = "GitLab token 已過期，請先更新再重試。";
        assert!(check_text(text).is_err());
        let display = answer_text(text).expect("normal expiry advice must survive");
        assert!(display.contains("過期"));
        check_text(&display).unwrap();
    }

    #[test]
    fn answer_links_are_removed_without_losing_the_status() {
        let text = "查閱 https://service.example.invalid/jobs/42，確認建置失敗。";
        assert!(check_text(text).is_err());
        let display = answer_text(text).expect("surrounding explanation must survive");
        assert!(display.contains("建置失敗"));
        assert!(!display.contains("service.example"));
        check_text(&display).unwrap();
    }

    #[test]
    fn descriptors_do_not_change_the_input_policy() {
        for text in [
            "Access token expired",
            "GitLab token is expired.",
            "GitLab token 過期, 請更新",
            "GitLab token 已過期，請參考 https://example.invalid/help",
            "提示「GitLab token 已失效」，請更新。",
            "異常訊息為 \"authorization missing\"。",
            "Kubernetes Secret 已過期，請檢查其有效期限。",
            "Bearer token 不可用。",
            "Kubernetes Secret 已失效。",
            "Authorization header 缺少必要資訊。",
            "請更新 API key。",
            "需要重新確認Token到期時間",
        ] {
            assert!(check_text(text).is_err());
            let display = answer_text(text).unwrap();
            assert!(display != text);
            check_text(&display).unwrap();
            assert!(check_text(text).is_err());
        }
        let plain = "延遲  231ms。";
        assert_eq!(answer_text(plain).unwrap(), plain);
    }

    #[test]
    fn credentials_and_personal_data_are_never_released_by_cleaning_a_label() {
        for text in [
            "token=fake",
            "token ：fake",
            "token value",
            "SECRET: fake",
            r#"{"token":"fixture"}"#,
            "Authorization Bearer fake",
            "Authorization: Bearer fake",
            "api_key 123456",
            "token 是 fixture",
            "token 為測試短值",
            "Authorization: Bearer test",
            "user@example.invalid 參考 https://service.example.invalid/",
            "token 已過期。token=fixture",
            "token 已過期。ｓｅｃｒｅｔ＝fixture",
            "auth_token=fixture",
            "token\nfixture",
            "token 已失效。user@example.invalid",
            "https://service.example.invalid/ user@example.invalid",
            "https://service.example.invalid/",
            "token 已失效。\u{0001}",
            "token 已失效。@",
        ] {
            assert!(answer_text(text).is_err());
        }
        for prefix in ["glpat", "ｇｌｐａｔ", "glrt"] {
            assert!(answer_text(&format!("token 已過期。{prefix}-syntheticValue")).is_err());
        }
        assert!(answer_text(&format!("token 已過期。{}_{}", "ghp", "x".repeat(17))).is_err());
        assert!(answer_text(&"x ".repeat(2049)).is_err());
    }

    #[test]
    fn url_content_is_not_released_in_displayed_text() {
        let text = "API key 過期，參考 https://user:example@example.invalid/path?token=fake&item=1#another；建議更新。";
        let display = answer_text(text).unwrap();
        assert_eq!(display, "API 金鑰 過期，參考 〔網址已隱藏〕；建議更新。");
        check_text(&display).unwrap();
    }
}
