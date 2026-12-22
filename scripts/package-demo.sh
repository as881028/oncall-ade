#!/bin/sh
# Build the app only. Local builds use an ad-hoc signature by default.
set -eu
cd "$(dirname "$0")/../apps/desktop/src-tauri"
app="${ADE_APP_OUT:-target/release/Oncall ADE Demo.app}"
package_id=$(cargo pkgid --locked)
version=${package_id##*[#@]}
tauri_version=$(node -p "require('./tauri.conf.json').version")
notes_version=$(node -p "require('../releases.json')[0].version")
[ "$version" = "$tauri_version" ] && [ "$version" = "$notes_version" ] || {
  echo "Cargo, Tauri and release notes must have the same version." >&2
  exit 1
}
(cd .. && npm run build)
cargo build --release --locked
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "${CARGO_TARGET_DIR:-target}/release/oncall-ade" "$app/Contents/MacOS/oncall-ade"
cp icons/icon.icns "$app/Contents/Resources/icon.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.oncall.ade.desktop</string>
<key>CFBundleExecutable</key><string>oncall-ade</string>
<key>CFBundleName</key><string>Oncall ADE</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleIconFile</key><string>icon.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
if [ -n "${ADE_MACOS_APP_IDENTITY:-}" ]; then
  codesign --force --options runtime --timestamp --sign "$ADE_MACOS_APP_IDENTITY" "$app"
else
  codesign --force --sign - "$app"
fi
codesign --verify --strict "$app"
