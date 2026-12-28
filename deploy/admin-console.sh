#!/usr/bin/env bash
# The operator's admin console (SYS-platform-beta/admin-console) on 127.0.0.1:3600, driving the live compose stack.
# Usage: deploy/admin-console.sh <watchdog.env>   (the same env file as the watchdog: COMPOSE_PROJECT, WATCHDOG_STATE)
# Prints the sign-in URL. Never publish the port or route it through the tunnel; on a VPS use `ssh -L 3600:localhost:3600`.
set -eu
ENV_FILE=${1:?usage: admin-console.sh <watchdog.env>}
set -a
source "$ENV_FILE"
set +a
# Server › Settings writes this file (SYS-platform-beta/console-settings).
# bash, not zsh (s498 VPS: Ubuntu has no zsh): the absolute path without zsh's ${ENV_FILE:A}.
export LAZARUSMUD_WATCHDOG_ENV_FILE="$(cd "$(dirname "$ENV_FILE")" && pwd)/$(basename "$ENV_FILE")"
cd "$(dirname "$0")/../packages/engine"
ADMIN_TARGET=container exec node --import tsx src/admin/console.ts
