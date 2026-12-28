#!/bin/zsh
# One watchdog pass (SYS-platform-beta/observability), run by launchd every 60 s. Usage: watchdog.sh <watchdog.env> [--dry-run]
set -eu
ENV_FILE=${1:?usage: watchdog.sh <watchdog.env> [--dry-run]}
shift
set -a
source "$ENV_FILE"
set +a
cd "$(dirname "$0")/../packages/engine"
exec node --import tsx src/admin/watchdog.ts "$@"
