# Shared checks for the Linux install scripts (install-watchdog.sh, install-admin-console.sh). Sourced, never run.
# SYS-platform-beta/installer-preflight-fixes, SYS-platform-beta/linux-user-manager-groups.

# systemd keeps a user manager only for a real sign-in (ssh, a desktop). Under su or sudo there is none, and every
# systemctl --user call fails with a bus error.
need_user_systemd() {
  command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1 && return 0
  echo "systemd has no user session for $USER here, so the $1 cannot be installed as a background job." >&2
  echo "Sign in over ssh as $USER (not with su or sudo), then run this again." >&2
  exit 1
}

# The user manager keeps the groups it started with. If it started before `usermod -aG docker`, the jobs it runs
# cannot use Docker even though this shell can, and the watchdog reports that the game's container does not exist.
# True when this shell is in the docker group and the manager is not.
user_manager_lacks_docker() {
  local gid pid
  gid=$(getent group docker 2>/dev/null | cut -d: -f3)
  [[ -n $gid ]] || return 1
  id -G | tr ' ' '\n' | grep -qx "$gid" || return 1
  pid=$(systemctl show "user@$(id -u).service" -p MainPID --value 2>/dev/null)
  [[ $pid =~ ^[1-9][0-9]*$ && -r /proc/$pid/status ]] || return 1
  ! awk '/^Groups:/ { for (i = 2; i <= NF; i++) print $i }' "/proc/$pid/status" | grep -qx "$gid"
}

need_user_manager_docker() {
  user_manager_lacks_docker || return 0
  echo "Your background jobs cannot use Docker yet: they started before you joined the docker group." >&2
  echo "Close every session of yours (also a console in your host's web panel) and sign in again," >&2
  echo "or run: sudo systemctl restart user@$(id -u)" >&2
  echo "Then run this again." >&2
  exit 1
}

# A value for a sed replacement into a systemd unit (the delimiter is |): systemd reads % as a specifier, so it is
# doubled; sed reads \, | and & specially, so they are escaped.
esc_unit() {
  local s=${1//%/%%}
  s=${s//\\/\\\\}
  s=${s//|/\\|}
  s=${s//&/\\&}
  printf '%s' "$s"
}

# The linger note, once: the installer (deploy/install.mjs) asks about linger itself and sets LAZARUSMUD_INSTALLER.
linger_note() {
  [[ -n ${LAZARUSMUD_INSTALLER:-} ]] && return 0
  if [[ $(loginctl show-user "$USER" -p Linger --value 2>/dev/null || echo no) != yes ]]; then
    echo "Note: the $1 runs only while you are signed in. To keep it on after you sign out and across reboots: sudo loginctl enable-linger $USER"
  fi
}

# The node path to write into a background job. A Node from fnm is on PATH through a folder under /run made for one
# shell, which is gone after a reboot, so the job gets the real file behind it. Any other path stays as it is: a
# package manager's link keeps working when Node is updated.
lasting_node() {
  case $1 in
    /run/*|*/fnm_multishells/*) "$1" -p 'require("fs").realpathSync(process.execPath)' ;;
    *) printf '%s\n' "$1" ;;
  esac
}
