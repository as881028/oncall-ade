#!/bin/sh
# Launch the desktop with a supervised set of local sources.
set -eu
cd "$(dirname "$0")/.."
export ADE_SHARED_LAB=interactive
exec sh scripts/source-lab.sh
