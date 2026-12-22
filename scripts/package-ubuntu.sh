#!/bin/sh
# Run natively on an Ubuntu desktop of the target architecture.
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)" != Linux ] || [ ! -f /etc/os-release ]; then
  echo "Build this package on Ubuntu." >&2
  exit 1
fi
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "Ubuntu required" >&2; exit 1; }
for tool in git node npm cargo dpkg-deb dpkg-architecture pkg-config; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
pkg-config --exists webkit2gtk-4.1 sqlite3 gtk+-3.0 || {
  echo "See docs/validation/ubuntu.md for WebKitGTK, SQLite and GTK dependencies" >&2
  exit 1
}
arch=$(dpkg-architecture -qDEB_HOST_ARCH)
revision=$(git rev-list --count HEAD)
cd apps/desktop
npm ci --no-audit --no-fund --ignore-scripts
cd src-tauri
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
out="${CARGO_TARGET_DIR:-target}/release"
stage=$(mktemp -d)
trap 'rm -r "$stage"' EXIT
chmod 755 "$stage"
mkdir -p "$stage/DEBIAN" "$stage/usr/bin" "$stage/usr/share/applications"
install -m755 "$out/oncall-ade" "$stage/usr/bin/oncall-ade"
mkdir -p "$stage/usr/share/icons/hicolor/256x256/apps"
install -m644 icons/256x256.png "$stage/usr/share/icons/hicolor/256x256/apps/oncall-ade.png"
cat > "$stage/DEBIAN/control" <<EOF
Package: oncall-ade-demo
Version: ${version}+git$revision
Architecture: $arch
Maintainer: Oncall ADE <demo@example.invalid>
Depends: libwebkit2gtk-4.1-0, libgtk-3-0t64, libsqlite3-0, libnotify-bin, curl, xdg-utils
Recommends: fonts-noto-cjk
Description: Oncall ADE desktop for on-call work
EOF
cat > "$stage/usr/share/applications/oncall-ade.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Oncall ADE
Exec=/usr/bin/oncall-ade
Icon=oncall-ade
Terminal=false
Categories=Development;
EOF
deb="$out/oncall-ade-demo_$arch.deb"
dpkg-deb --root-owner-group --build "$stage" "$deb"
dpkg-deb --info "$deb"
dpkg-deb --contents "$deb"
