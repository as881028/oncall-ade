use super::*;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::json;

fn encode(value: &[u8]) -> String {
    value.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn release_notes_match_running_app_and_use_numeric_order() {
    let info = update_info().unwrap();
    assert_eq!(info.releases[0].version, CURRENT);
    assert!(info
        .releases
        .windows(2)
        .all(|p| p[0].validate().unwrap() > p[1].validate().unwrap()));
    assert!(version("2.10.0").unwrap() > version("2.9.99").unwrap());
    for bad in [
        "",
        "2.01.1",
        "2.0",
        "1.2.3-rc1",
        "2.3.4/other",
        "-1.0.0",
        "2.0.3.4",
        "1.2.4294967296",
    ] {
        assert!(version(bad).is_err());
    }
}

#[test]
fn credentials_are_only_for_an_explicit_gitlab_origin() {
    let mut cfg:Config=serde_json::from_value(json!({"source":"https://gitlab.test/team",
        "public_key":encode(SigningKey::from_bytes(&[6;32]).verifying_key().as_bytes()),"gitlab_project":5})).unwrap();
    assert!(cfg.key().is_ok() && cfg.automatic);
    for url in [
        "http://gitlab.test",
        "https://token@gitlab.test",
        "https://gitlab.test/?token=x",
        "http://127.0.0.1",
        "http://127.0.0.1:9@untrusted.test",
        "http://127.0.0.1:0",
        "/tmp/fixture",
        "./feed",
    ] {
        cfg.source = url.into();
        assert!(cfg.key().is_err(), "{url}");
    }
    cfg.source = "http://127.0.0.1:18882".into();
    assert!(cfg.key().is_ok());
    cfg.token_file = Some("relative".into());
    assert!(cfg.key().is_err());
    cfg.token_file = Some("/tmp/example".into());
    cfg.gitlab_project = None;
    assert!(cfg.key().is_err());
}

#[test]
fn active_questions_and_investigations_block_installation() {
    let mut b = Board::default();
    assert!(idle(&b).is_ok());
    b.model.question = "查證中".into();
    assert_eq!(idle(&b).unwrap_err(), BUSY);
    b.model.question.clear();
    b.model.executing = Some(("OPS-1".into(), 1));
    assert_eq!(idle(&b).unwrap_err(), BUSY);
    b.model.executing = None;
    let c = b.cases.entry("OPS-1".into()).or_default();
    c.sessions.entry("standard".into()).or_default().state = "running".into();
    assert_eq!(idle(&b).unwrap_err(), BUSY);
    b.cases
        .get_mut("OPS-1")
        .unwrap()
        .sessions
        .get_mut("standard")
        .unwrap()
        .state = "done".into();
    assert!(idle(&b).is_ok());
}

#[test]
fn signed_feed_and_cached_package_are_checked_separately() {
    let dir =
        std::env::temp_dir().join(format!("ade-feed-{}-{}", std::process::id(), crate::now()));
    fs::create_dir(&dir).unwrap();
    let downloads = dir.join("cache");
    fs::create_dir(&downloads).unwrap();
    let key = SigningKey::from_bytes(&[12; 32]);
    let cfg = Config {
        source: dir.to_string_lossy().into(),
        public_key: encode(key.verifying_key().as_bytes()),
        automatic: true,
        gitlab_project: None,
        token_file: None,
    };
    let emit = |product: &str, v: &str, arch: &str| {
        let payload = json!({"product":product,
            "release":{"version":v,"title":"值班程式","changes":["更新提醒"]},
            "packages":{(arch):{"size":3,"sha256":format!("{:x}",Sha256::digest(b"abc"))}}})
        .to_string();
        let signature = encode(&key.sign(payload.as_bytes()).to_bytes());
        fs::write(
            dir.join("latest.json"),
            json!({"payload":payload,"signature":signature}).to_string(),
        )
        .unwrap();
    };
    let product = "local.oncall.ade.desktop";
    let next = "9999.0.1";
    let arch = platform().0;
    for v in [CURRENT, "0.0.0"] {
        emit(product, v, arch);
        assert!(cfg.offer().unwrap().is_none());
    }
    emit("other", next, arch);
    assert_eq!(cfg.offer().unwrap_err(), INVALID);
    emit(product, next, "other");
    assert!(cfg.offer().is_err());
    emit(product, next, arch);
    let offer = cfg.offer().unwrap().unwrap();
    let original = dir.join(offer.name());
    let cached = downloads.join(offer.name());
    fs::write(&original, "abc").unwrap();
    offer.stage(&cfg, &downloads).unwrap();
    assert!(offer.verify(&cached).is_ok());
    fs::write(&cached, "xyz").unwrap();
    assert_eq!(offer.verify(&cached).unwrap_err(), CORRUPT);
    offer.stage(&cfg, &downloads).unwrap();
    fs::remove_file(&cached).unwrap();
    for data in ["ab", "abcd", "abd"] {
        fs::write(&original, data).unwrap();
        assert_eq!(offer.stage(&cfg, &downloads).unwrap_err(), CORRUPT);
        assert_eq!(fs::read_dir(&downloads).unwrap().count(), 0);
    }
    fs::remove_dir_all(&dir).unwrap();
}
