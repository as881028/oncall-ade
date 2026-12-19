#!/bin/sh
# Keep ADE subscription sign-in separate from personal OpenCode and Codex profiles.
set -eu
umask 077
root="${ADE_RUNTIME_DIR:-$HOME/.local/share/oncall-ade/runtime}"
profile="$root/subscription"
mkdir -p "$profile"
cd "$profile"
case "${1:-browser}" in
  browser|headless) set -- auth login --provider openai --method "ChatGPT Pro/Plus (${1:-browser})" ;;
  logout) set -- auth logout ;;
  *) echo "Usage: sh scripts/chatgpt-login.sh [browser|headless|logout]" >&2; exit 2 ;;
esac
exec env -i HOME="$profile" PATH=/usr/bin:/bin OPENCODE_DISABLE_AUTOUPDATE=1 OPENCODE_DISABLE_MODELS_FETCH=1 "$root/opencode-1.19.6" "$@"
