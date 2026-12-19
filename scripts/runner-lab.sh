#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
runtime="$HOME/.local/share/oncall-ade/runtime"
for tool in node opencode engine/ollama; do
  if [ ! -x "$runtime/$tool" ]; then
    echo "缺少本機模型工具 $tool，請先依 docs/specs/Oncall-ADE-Spec-v2.0.md 設定環境。" >&2
    exit 1
  fi
done
exec "$runtime/node" scripts/runner-lab/server.cjs
