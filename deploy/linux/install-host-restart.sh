#!/usr/bin/env bash
# SYS-platform-beta/host-maintenance-restart (owner s823): let this Linux host restart itself for system updates, only when
# the system says one is needed, inside the weekly window set in the console (Game Options › Restarts for system
# updates). Two pieces:
#   1. a systemd user timer (lazarusmud-host-restart.timer) that runs `deploy/host-restart.mjs tick` every minute;
#   2. one sudoers rule, /etc/sudoers.d/lazarusmud-host-restart, so this user may run `systemctl reboot` and nothing else
#      without a password. This step asks for sudo once. It is checked with visudo before it is put in place.
# Needs: node 22+ on PATH, the repo's packages installed, docker usable without sudo (docker group), as the watchdog.
# Usage: deploy/linux/install-host-restart.sh <watchdog.env>     (run again after moving the repo or the data folder)
#        deploy/linux/install-host-restart.sh --uninstall         (removes both pieces; asks for sudo for the rule)
# Try it first, with nothing restarting (the game really closes and opens again, warning players for N minutes):
#   node deploy/host-restart.mjs run --dry-run --minutes 1 --pretend-needed --env <watchdog.env>
set -euo pipefail
USER=${USER:-$(id -un)}  # unset under sudo -u, su without -l, docker exec
UNIT=lazarusmud-host-restart
UNIT_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
RULE=/etc/sudoers.d/lazarusmud-host-restart

if [[ ${1:-} == --uninstall ]]; then
  systemctl --user disable --now $UNIT.timer 2>/dev/null || true
  rm -f "$UNIT_DIR/$UNIT.service" "$UNIT_DIR/$UNIT.timer"
  systemctl --user daemon-reload
  # /etc/sudoers.d can be closed to this user, so a rule out of sight is removed too.
  if [[ -e $RULE || ! -x $(dirname "$RULE") ]]; then sudo rm -f "$RULE"; fi
  ENV_FILE=${LAZARUSMUD_WATCHDOG_ENV_FILE:-${LAZARUSMUD_DATA:-$HOME/lazarusmud-data}/watchdog.env}
  # shellcheck source=/dev/null
  STATE=$([[ -f $ENV_FILE ]] && { set -a; . "$ENV_FILE"; printf '%s' "${WATCHDOG_STATE:-}"; } || true)
  [[ -n $STATE ]] && rm -f "$(dirname "$STATE")/host-restart-allowed"
  echo "restart for system updates removed"
  exit 0
fi

ENV_FILE=$(realpath "${1:?usage: install-host-restart.sh <watchdog.env> | --uninstall}")
REPO=$(realpath "$(dirname "$0")/../..")
NODE=$(command -v node) || { echo "node is not on PATH" >&2; exit 1; }
major=$("$NODE" -p 'process.versions.node.split(".")[0]')
(( major >= 22 )) || { echo "node $major is too old: node 22 or newer is needed" >&2; exit 1; }
SYSTEMCTL=$(command -v systemctl) || { echo "systemctl is not on PATH: this needs a systemd host" >&2; exit 1; }
# shellcheck source=preflight.sh
. "$REPO/deploy/linux/preflight.sh"
NODE=$(lasting_node "$NODE")
need_user_systemd "restart for system updates"
need_user_manager_docker

# shellcheck source=/dev/null
STATE=$(set -a; . "$ENV_FILE"; printf '%s' "${WATCHDOG_STATE:-}")
[[ -n $STATE ]] || { echo "WATCHDOG_STATE is not set in $ENV_FILE" >&2; exit 1; }
STATE_DIR=$(dirname "$(realpath -m "$STATE")")
LOG=$STATE_DIR/host-restart.log
mkdir -p "$STATE_DIR" "$UNIT_DIR"

# The rule: this user, this one command. visudo checks it before it goes in place (a broken sudoers file locks sudo out).
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
printf '# LazarusMUD restart for system updates (deploy/linux/install-host-restart.sh): %s may restart the computer.\n%s ALL=(root) NOPASSWD: %s reboot\n' \
  "$USER" "$USER" "$SYSTEMCTL" > "$tmp"
echo "Adding the sudoers rule $RULE (sudo asks for your password once):"
sudo visudo -cf "$tmp" >/dev/null
sudo install -m 0440 -o root -g root "$tmp" "$RULE"
sudo -n -l "$SYSTEMCTL" reboot >/dev/null || { echo "The rule is in place but sudo does not allow it; see $RULE" >&2; exit 1; }
# host-restart.mjs reads this each minute: the rule itself may be out of this user's sight (ALLOWED_FILE there).
: > "$STATE_DIR/host-restart-allowed"

sed -e "s|@REPO@|$(esc_unit "$REPO")|g" -e "s|@NODE@|$(esc_unit "$NODE")|g" -e "s|@ENV_FILE@|$(esc_unit "$ENV_FILE")|g" \
  -e "s|@LOG@|$(esc_unit "$LOG")|g" "$REPO/deploy/linux/$UNIT.service" > "$UNIT_DIR/$UNIT.service"
cp "$REPO/deploy/linux/$UNIT.timer" "$UNIT_DIR/$UNIT.timer"
systemctl --user daemon-reload
systemctl --user enable $UNIT.timer >/dev/null
systemctl --user restart $UNIT.timer

"$NODE" "$REPO/deploy/host-restart.mjs" check --env "$ENV_FILE"
echo "Installed. Each pass is logged to $LOG; set the weekly time in the console (Game Options › Restarts for System Updates)."
linger_note "restart for system updates"
