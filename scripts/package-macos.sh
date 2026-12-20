#!/bin/sh
# Build a native Installer package without installing, notarizing or publishing it.
set -eu
[ "$(uname -s)" = Darwin ] || { echo "Build this package on macOS." >&2; exit 1; }
cd "$(dirname "$0")/../apps/desktop/src-tauri"
out="${CARGO_TARGET_DIR:-target}/release"
mkdir -p "$out"
stage=$(mktemp -d "$out/.oncall-package.XXXXXXXX")
trap 'rm -r "$stage"' EXIT

# Package only this build. Never ship existing test apps or release artifacts.
app="$stage/root/Oncall ADE.app"
ADE_APP_OUT="$app" sh ../../../scripts/package-demo.sh
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
identifier=$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")
case "$(lipo -archs "$app/Contents/MacOS/oncall-ade")" in
  arm64) arch=aarch64 ;;
  x86_64) arch=x86_64 ;;
  *) echo "Expected one arm64 or x86_64 application binary." >&2; exit 1 ;;
esac
name="oncall-ade-$version-macos-$arch.pkg"

# Pin the application to /Applications and replace the whole bundle on upgrade.
cat > "$stage/components.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><array><dict>
<key>RootRelativeBundlePath</key><string>Oncall ADE.app</string>
<key>BundleIsRelocatable</key><false/>
<key>BundleIsVersionChecked</key><true/>
<key>BundleHasStrictIdentifier</key><true/>
<key>BundleOverwriteAction</key><string>upgrade</string>
</dict></array></plist>
PLIST
set -- --root "$stage/root" --component-plist "$stage/components.plist" \
  --install-location /Applications --identifier "$identifier" --version "$version"
if [ -n "${ADE_MACOS_INSTALLER_IDENTITY:-}" ]; then
  set -- "$@" --sign "$ADE_MACOS_INSTALLER_IDENTITY" --timestamp
fi
pkgbuild "$@" "$stage/$name"
if [ -n "${ADE_MACOS_INSTALLER_IDENTITY:-}" ]; then
  pkgutil --check-signature "$stage/$name"
fi
mv "$stage/$name" "$out/$name"
echo "$out/$name"
