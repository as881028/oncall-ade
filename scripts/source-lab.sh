#!/bin/sh
# Checksummed native services. Only the tools are cached between runs.
set -eu
umask 077
cd "$(dirname "$0")/.."
base=$PWD
tools="${XDG_CACHE_HOME:-$HOME/.cache}/oncall-ade"
app=${ADE_LAB_BINARY:-$base/apps/desktop/src-tauri/target/release/oncall-ade}
if [ ! -x "$app" ]; then
  echo "Build apps/desktop and cargo build --release --locked in src-tauri first." >&2
  exit 1
fi
case "$(uname -s)-$(uname -m)" in
 Darwin-arm64)
   platform=darwin-arm64
   grafana=darwin_arm64
   node_hash=5ed4db0fcf1eaf84d91ad12462631d73bf4576c1377e192d222e48026a902640
   grafana_hash=d14e9f39577ebba18cf32eaeb25d9aefe3dcbae0300f3a0020e57c2d79bed5e1
   prom_hash=c17bc2c992f0b5515eebe2b4ccd626214f8e309a0fe6ec40ed13c42ec13d05fb
   ;;
 Linux-x86_64)
   platform=linux-x64
   grafana=linux_amd64
   node_hash=c33c39ed9c80deddde77c960d00119918b9e352426fd604ba41638d6526a4744
   grafana_hash=75d03b5ac2dc7b009625869355225d73e5b29866efbd999479bdd24429a695db
   prom_hash=e811827af26d822afb09a4f28314f61b618b12cff5369835a67f674d8b46f39a
   ;;
 *) echo "Requires Apple Silicon or Linux x86_64." >&2; exit 1;;
esac
cache="$tools/sources-1.7-$platform"
node="node-v22.22.0-$platform"
download() {
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 "$1" -o archive.tgz
  printf '%s  archive.tgz\n' "$2" | shasum -a 256 -c -
}
if [ ! -d "$cache" ]; then
  mkdir -p "$tools"
  stage=$(mktemp -d "$tools/install-XXXXXX")
  trap 'rm -rf "$stage"' EXIT
  (
    cd "$stage"
    download "https://nodejs.org/dist/v22.22.0/$node.tar.gz" "$node_hash"
    tar xzf archive.tgz
    export PATH="$stage/$node/bin:$PATH"
    mkdir grafana prom
    download "https://dl.grafana.com/grafana/release/12.3.1/grafana_12.3.1_20271043721_$grafana.tar.gz" "$grafana_hash"
    tar xzf archive.tgz -C grafana --strip-components 1
    download "https://github.com/prometheus/prometheus/releases/download/v3.5.0/prometheus-3.5.0.$(echo "$grafana" | tr _ -).tar.gz" "$prom_hash"
    tar xzf archive.tgz -C prom --strip-components 1
    download https://codeload.github.com/louislam/uptime-kuma/tar.gz/refs/tags/2.5.13 9968240ba82b8d2de27debf1f8031d3f75106db53df4f283997a6425c4140d1e
    tar xzf archive.tgz
    download https://github.com/louislam/uptime-kuma/releases/download/2.5.13/dist.tar.gz 1b31b32c0973ddab317f1cad577bc4a24f5de836b325c1679cfdedb84ef1bc55
    tar xzf archive.tgz -C uptime-kuma-2.5.13
    rm archive.tgz
    cd uptime-kuma-2.5.13
    npm ci --omit=dev --no-audit --no-fund
  )
  mv "$stage" "$cache"
  trap - EXIT
fi
exec "$cache/$node/bin/node" services/source-lab/run.cjs "$cache" "$app"
