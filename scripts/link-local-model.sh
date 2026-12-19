#!/bin/sh
# Link existing per-user binaries and an existing Ollama model store. Never fetch or overwrite.
set -eu
umask 077
if [ "$#" -eq 0 ]; then
  for name in node opencode ollama; do
    command -v "$name" >/dev/null || { echo "Missing $name on PATH" >&2; exit 1; }
  done
  set -- "$(command -v node)" "$(command -v opencode)" "$(command -v ollama)" "${OLLAMA_MODELS:-$HOME/.ollama/models}"
fi
if [ "$#" -ne 4 ]; then
  echo "Usage: $0 /absolute/node /absolute/opencode /absolute/ollama /absolute/models" >&2
  exit 2
fi
for target in "$@"; do
  case "$target" in /*) ;; *) echo "Absolute paths required" >&2; exit 2;; esac
done
for tool in "$1" "$2" "$3"; do test -f "$tool" && test -x "$tool" || exit 2; done
"$1" -e 'if(Number(process.versions.node.split(".")[0])<22)process.exit(1)'
model="${ADE_LOCAL_MODEL:-qwen2.5:7b}"
printf '%s\n' "$model" | LC_ALL=C grep -Eq '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$' || exit 2
test -f "$4/manifests/registry.ollama.ai/library/${model%:*}/${model#*:}" || { echo "Missing local model" >&2; exit 1; }
root="${ADE_RUNTIME_DIR:-$HOME/.local/share/oncall-ade/runtime}"
case "$root" in /*) ;; *) echo "Absolute runtime path required" >&2; exit 2;; esac
if [ -d "$root" ]; then
  if [ "$root/node" -ef "$1" ] && [ "$root/opencode" -ef "$2" ] &&
     [ "$root/engine/ollama" -ef "$3" ] && [ "$root/models" -ef "$4" ]; then
    echo "Already linked"
    exit 0
  fi
  echo "Existing runtime differs, kept unchanged" >&2
  exit 1
fi
mkdir -p "$(dirname "$root")"
mkdir "$root"
mkdir "$root/engine"
ln -s "$1" "$root/node"
ln -s "$2" "$root/opencode"
ln -s "$3" "$root/engine/ollama"
ln -s "$4" "$root/models"
echo "Linked the local model runtime. Verify with tests/model-smoke.cjs."
