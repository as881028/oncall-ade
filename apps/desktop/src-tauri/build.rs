fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/notify.m");
        cc::Build::new()
            .file("src/notify.m")
            .flags(["-fobjc-arc", "-fblocks"])
            .compile("ade_notify");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }
    tauri_build::build()
}
