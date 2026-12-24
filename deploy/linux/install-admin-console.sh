#!/usr/bin/env bash
# SYS-platform-beta/admin-console-cross-platform: the admin console on a Linux host, always on and one command away.
#   1. a systemd user unit (lazarusmud-admin-console) keeps it running on 127.0.0.1:<port> (ADMIN_CONSOLE_PORT in the
#      watchdog.env, default 3600);
#   2. `lazarusmud-admin` in ~/.local/bin signs you in (opens the browser, or prints the link on a box with no desktop),
#      and starts / stops / restarts the service; a desktop session also gets a "LazarusMUD Admin" launcher.
# Needs: node 22+ on PATH, the repo's packages installed (pnpm install), and docker usable without sudo (docker group).
# Usage: deploy/linux/install-admin-console.sh [watchdog.env]   (run again after moving the repo or the data folder)
#   With no path it finds the settings itself: the file the installed unit already uses, else $LAZARUSMUD_DATA/watchdog.env,
#   else ~/lazarusmud-data/watchdog.env (the installer's default data folder).
# Uninstall: systemctl --user disable --now lazarusmud-admin-console; rm ~/.config/systemd/user/lazarusmud-admin-console.service
#            ~/.local/bin/lazarusmud-admin ~/.local/share/applications/lazarusmud-admin.desktop
set -euo pipefail
USER=${USER:-$(id -un)}  # unset under sudo -u, su without -l, docker exec
REPO=$(realpath "$(dirname "$0")/../..")
ENGINE=$REPO/packages/engine
UNIT=lazarusmud-admin-console
UNIT_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
BIN=$HOME/.local/bin/lazarusmud-admin
DESKTOP=${XDG_DATA_HOME:-$HOME/.local/share}/applications/lazarusmud-admin.desktop

ENV_FILE=${1:-}
if [[ -z $ENV_FILE ]]; then
  tried=()
  [[ -f $UNIT_DIR/$UNIT.service ]] &&
    tried+=("$(sed -n 's/^Environment=LAZARUSMUD_WATCHDOG_ENV_FILE=//p' "$UNIT_DIR/$UNIT.service" | grep -v '\\' | head -1)")
  [[ -n ${LAZARUSMUD_DATA:-} ]] && tried+=("$LAZARUSMUD_DATA/watchdog.env")
  tried+=("$HOME/lazarusmud-data/watchdog.env")
  for f in "${tried[@]}"; do [[ -n $f && -f $f ]] && { ENV_FILE=$f; break; }; done
  if [[ -z $ENV_FILE ]]; then
    echo "Can't find your console settings (watchdog.env). Looked for:" >&2
    for f in "${tried[@]}"; do [[ -n $f ]] && echo "  $f" >&2; done
    echo "If you haven't installed LazarusMUD yet, run the installer: node deploy/install.mjs" >&2
    echo "If your data folder is somewhere else, run: deploy/linux/install-admin-console.sh <data folder>/watchdog.env" >&2
    exit 1
  fi
  echo "Using the settings in $ENV_FILE"
fi
[[ -f $ENV_FILE ]] || { echo "No such file: $ENV_FILE" >&2; exit 1; }
ENV_FILE=$(realpath "$ENV_FILE")

NODE=$(command -v node) || { echo "node is not on PATH" >&2; exit 1; }
major=$("$NODE" -p 'process.versions.node.split(".")[0]')
(( major >= 22 )) || { echo "node $major is too old: --env-file needs node 22 or newer" >&2; exit 1; }
[[ -d $ENGINE/node_modules/tsx ]] || { echo "Run pnpm install in $REPO first" >&2; exit 1; }
docker info >/dev/null 2>&1 || echo "Warning: 'docker info' failed for $USER; the console needs docker without sudo (docker group)." >&2
# shellcheck source=preflight.sh
. "$REPO/deploy/linux/preflight.sh"
NODE=$(lasting_node "$NODE")
need_user_systemd "admin console"
need_user_manager_docker

# The same lookups as admin/consoleHost.ts: the log sits next to WATCHDOG_STATE.
# shellcheck source=/dev/null
STATE=$(set -a; . "$ENV_FILE"; printf '%s' "${WATCHDOG_STATE:-}")
[[ -n $STATE ]] || { echo "WATCHDOG_STATE is not set in $ENV_FILE" >&2; exit 1; }
PORT=$(set -a; . "$ENV_FILE"; printf '%s' "${ADMIN_CONSOLE_PORT:-3600}")
[[ $PORT =~ ^[0-9]+$ ]] && (( PORT >= 1024 && PORT <= 65535 )) ||
  { echo "ADMIN_CONSOLE_PORT in $ENV_FILE must be a number from 1024 to 65535" >&2; exit 1; }
STATE_DIR=$(dirname "$(realpath -m "$STATE")")
LOG=$STATE_DIR/admin-console.log
mkdir -p "$STATE_DIR" "$UNIT_DIR" "$(dirname "$BIN")" "$(dirname "$DESKTOP")"

if ss -ltnH "sport = :$PORT" 2>/dev/null | grep -q . && ! systemctl --user is-active --quiet $UNIT; then
  name=$(ss -ltnpH "sport = :$PORT" 2>/dev/null | grep -o 'users:(("[^"]*' | head -1 | cut -d'"' -f2 || true)
  echo "Another program already uses port $PORT${name:+: $name}." >&2
  echo "If it is a console you started by hand, stop it. Otherwise pick a free port, put ADMIN_CONSOLE_PORT=<port> in" >&2
  echo "$ENV_FILE, and run this again." >&2
  exit 1
fi

sed -e "s|@ENGINE@|$(esc_unit "$ENGINE")|g" -e "s|@NODE@|$(esc_unit "$NODE")|g" -e "s|@ENV_FILE@|$(esc_unit "$ENV_FILE")|g" \
  -e "s|@LOG@|$(esc_unit "$LOG")|g" "$REPO/deploy/linux/$UNIT.service" > "$UNIT_DIR/$UNIT.service"
systemctl --user daemon-reload
systemctl --user enable $UNIT >/dev/null
systemctl --user restart $UNIT

code=
for _ in $(seq 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)
  [[ $code == 401 || $code == 200 ]] && break
  sleep 1
done
[[ $code == 401 || $code == 200 ]] || { echo "The console didn't answer on :$PORT; see $LOG" >&2; exit 1; }

# The token and session secret are made 0600 by the console; the folder can be private too.
chmod 700 "$STATE_DIR" 2>/dev/null || true

cat > "$BIN" <<EOF
#!/usr/bin/env bash
# LazarusMUD admin console: lazarusmud-admin [open | url | status | start | stop | restart]   (deploy/linux/install-admin-console.sh)
cd "$ENGINE" && NODE_NO_WARNINGS=1 exec "$NODE" --env-file="$ENV_FILE" --import tsx src/admin/consoleCtl.ts "\$@"
EOF
chmod 755 "$BIN"

cat > "$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=LazarusMUD Admin
Comment=Sign in to the LazarusMUD admin console
Exec="$BIN" open
Terminal=false
Categories=Network;
EOF

linger_note console
echo "Admin console: always on at http://127.0.0.1:$PORT (unit $UNIT, log $LOG)"
echo "Sign in: $BIN (or the LazarusMUD Admin launcher). It keeps you signed in for 30 days; bookmark the page."
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Add ~/.local/bin to PATH, or run $BIN";; esac
