use super::*;

fn run(command: &mut Command) {
    let out = command.output().unwrap();
    assert!(
        out.status.success(),
        "{command:?} {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

fn bundle(folder: &Path, name: &str, version: &str) -> PathBuf {
    let app = folder.join(name);
    fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
    fs::write(
        app.join("Contents/Info.plist"),
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.oncall.ade.desktop</string>
<key>CFBundleExecutable</key><string>oncall-ade</string>
<key>CFBundleName</key><string>Oncall ADE</string>
<key>CFBundleVersion</key><string>{version}</string>
<key>CFBundleShortVersionString</key><string>{version}</string>
<key>CFBundlePackageType</key><string>APPL</string></dict></plist>"#
        ),
    )
    .unwrap();
    let source = folder.join("fixture.c");
    fs::write(&source, "int main(void) { return 0; }").unwrap();
    run(Command::new("/usr/bin/cc")
        .arg(&source)
        .arg("-o")
        .arg(app.join(EXECUTABLE)));
    fs::remove_file(source).unwrap();
    run(Command::new("/usr/bin/codesign")
        .args(["--force", "--sign", "-"])
        .arg(&app));
    app
}

#[test]
fn macos_package_rejects_mismatch_before_swapping_and_keeps_previous_app() {
    let dir = private_dir(&std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let current = super::super::CURRENT;
    let app = bundle(&dir, "Oncall ADE 隔離測試.app", current);
    let exe = app.join(EXECUTABLE);
    let root = dir.join("root");
    let next = "100.0.0";
    let new = bundle(&root, "Oncall ADE.app", next);
    let pkg = dir.join("package.pkg");
    let package = || {
        run(Command::new("/usr/bin/pkgbuild")
            .arg("--root")
            .arg(&root)
            .args([
                "--install-location",
                "/Applications",
                "--identifier",
                "local.oncall.ade.desktop",
                "--version",
                next,
            ])
            .arg(&pkg))
    };
    package();
    validate(&app, current).unwrap();
    assert_eq!(apply(&pkg, current, &exe).unwrap_err(), INVALID);
    assert_eq!(apply(&pkg, "0.1.0", &exe).unwrap_err(), INVALID);
    let private = fs::metadata(&app).unwrap().permissions();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&app, fs::Permissions::from_mode(0o555)).unwrap();
    assert_eq!(apply(&pkg, next, &exe).unwrap_err(), INSTALLER_NEEDED);
    fs::set_permissions(&app, private).unwrap();
    assert_eq!(apply(&pkg, "100.0.1", &exe).unwrap_err(), INVALID);
    validate(&app, current).unwrap();
    let message = apply(&pkg, next, &exe).unwrap();
    validate(&app, next).unwrap();
    let backup = Path::new(message.split_once("舊版備份位於 ").unwrap().1);
    assert!(backup.starts_with(&dir));
    assert_eq!(
        fs::metadata(backup.parent().unwrap()).unwrap().mode() & 0o077,
        0
    );
    validate(backup, current).unwrap();
    // An invalidated code signature cannot replace the verified original.
    let mut binary = fs::read(new.join(EXECUTABLE)).unwrap();
    binary[512] ^= 0x01;
    fs::write(new.join(EXECUTABLE), binary).unwrap();
    package();
    assert_eq!(
        apply(&pkg, next, &backup.join(EXECUTABLE)).unwrap_err(),
        INVALID
    );
    validate(backup, current).unwrap();
    fs::remove_dir_all(dir).unwrap();
}
