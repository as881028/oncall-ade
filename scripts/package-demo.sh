#!/bin/sh
# Build a local, ad-hoc signed arm64 app. Does not install, notarize or distribute it.
set -eu
cd "$(dirname "$0")/../apps/desktop/src-tauri"
app="${ADE_APP_OUT:-target/release/Oncall ADE Demo.app}"
(cd .. && npm run build)
cargo build --release --locked
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp target/release/oncall-ade "$app/Contents/MacOS/oncall-ade"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.oncall.ade.desktop</string>
<key>CFBundleExecutable</key><string>oncall-ade</string>
<key>CFBundleName</key><string>Oncall ADE</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>2.70.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
