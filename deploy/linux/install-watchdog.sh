#!/usr/bin/env bash
# SYS-platform-beta/watchdog-backup-cross-platform: the watchdog on a Linux host (deploy/guide/index.html#watchdog), the systemd version of the
# Mac's launchd job: a user timer (lazarusmud-watchdog.timer) runs one pass (lazarusmud-watchdog.service) every 60 s.
# Needs: node 22+ on PATH, the repo's packages installed (pnpm install), and docker usable without sudo (docker group).
# Usage: deploy/linux/install-watchdog.sh <watchdog.env>     (run again after moving the repo or the data folder)
#        deploy/linux/install-watchdog.sh --uninstall
# The log is watchdog.log next to WATCHDOG_STATE. A dry run first (prints the actions, takes none):
#   cd packages/engine && node --env-file=<watchdog.env> --import tsx src/admin/watchdog.ts --dry-run
set -euo pipefail
USER=${USER:-$(id -un)}  # unset under sudo -u, su without -l, docker exec
UNIT=lazarusmud-watchdog
UNIT_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user

if [[ ${1:-} == --uninstall ]]; then
  systemctl --user disable --now $UNIT.timer 2>/dev/null || true
  rm -f "$UNIT_DIR/$UNIT.service" "$UNIT_DIR/$UNIT.timer"
  systemctl --user daemon-reload
  echo "watchdog removed"
  exit 0
fi

ENV_FILE=$(realpath "${1:?usage: install-watchdog.sh <watchdog.env> | --uninstall}")
REPO=$(realpath "$(dirname "$0")/../..")
ENGINE=$REPO/packages/engine
NODE=$(command -v node) || { echo "node is not on PATH" >&2; exit 1; }
major=$("$NODE" -p 'process.versions.node.split(".")[0]')
(( major >= 22 )) || { echo "node $major is too old: --env-file needs node 22 or newer" >&2; exit 1; }
[[ -d $ENGINE/node_modules/tsx ]] || { echo "Run pnpm install in $REPO first" >&2; exit 1; }
docker info >/dev/null 2>&1 || echo "Warning: 'docker info' failed for $USER; the watchdog needs docker without sudo (docker group)." >&2
# shellcheck source=preflight.sh
. "$REPO/deploy/linux/preflight.sh"
NODE=$(lasting_node "$NODE")
need_user_systemd watchdog
need_user_manager_docker

# shellcheck source=/dev/null
STATE=$(set -a; . "$ENV_FILE"; printf '%s' "${WATCHDOG_STATE:-}")
[[ -n $STATE ]] || { echo "WATCHDOG_STATE is not set in $ENV_FILE" >&2; exit 1; }
STATE_DIR=$(dirname "$(realpath -m "$STATE")")
LOG=$STATE_DIR/watchdog.log
mkdir -p "$STATE_DIR" "$UNIT_DIR"
chmod 700 "$STATE_DIR" 2>/dev/null || true
chmod 600 "$ENV_FILE" 2>/dev/null || true  # it holds the GitHub token

sed -e "s|@ENGINE@|$(esc_unit "$ENGINE")|g" -e "s|@NODE@|$(esc_unit "$NODE")|g" -e "s|@ENV_FILE@|$(esc_unit "$ENV_FILE")|g" \
  -e "s|@LOG@|$(esc_unit "$LOG")|g" "$REPO/deploy/linux/$UNIT.service" > "$UNIT_DIR/$UNIT.service"
cp "$REPO/deploy/linux/$UNIT.timer" "$UNIT_DIR/$UNIT.timer"
passes() { if [[ -f $LOG ]]; then awk '/watchdog_pass/ { n++ } END { print n + 0 }' "$LOG"; else echo 0; fi; }
before=$(passes)
systemctl --user daemon-reload
systemctl --user enable $UNIT.timer >/dev/null
systemctl --user restart $UNIT.timer

# The first pass starts 5 s after the timer; wait for it to log.
for _ in $(seq 60); do
  (( $(passes) > before )) && break
  sleep 1
done
(( $(passes) > before )) || { echo "No watchdog pass logged yet; see $LOG and: journalctl --user -u $UNIT" >&2; exit 1; }

linger_note watchdog
echo "Watchdog: one pass a minute (timer $UNIT.timer, log $LOG). Last line:"
tail -n 1 "$LOG"
