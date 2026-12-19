#!/bin/sh
# Link existing per-user binaries and an existing Ollama model store. Never fetch or overwrite.
set -eu
umask 077
if [ "$#" -ne 4 ]; then
  echo "Usage: $0 /absolute/node /absolute/opencode /absolute/ollama /absolute/models" >&2
  exit 2
fi
for target in "$@"; do
  case "$target" in /*) ;; *) echo "Absolute paths required" >&2; exit 2;; esac
done
for tool in "$1" "$2" "$3"; do test -f "$tool" && test -x "$tool" || exit 2; done
"$1" -e 'if(Number(process.versions.node.split(".")[0])<22)process.exit(1)'
test -f "$4/manifests/registry.ollama.ai/library/qwen2.5/7b" || { echo "Missing qwen2.5:7b" >&2; exit 1; }
root="$HOME/.local/share/oncall-ade/runtime"
mkdir -p "$(dirname "$root")"
mkdir "$root"
mkdir "$root/engine"
ln -s "$1" "$root/node"
ln -s "$2" "$root/opencode"
ln -s "$3" "$root/engine/ollama"
ln -s "$4" "$root/models"
echo "Linked the local model runtime. Verify with tests/model-smoke.cjs."
