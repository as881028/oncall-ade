#!/bin/sh
# Use an installed binary with an isolated synthetic provider, CLI and desktop.
set -eu
cd "$(dirname "$0")/.."
umask 077
exec node tests/native-opencode/fixture.cjs "$@"
