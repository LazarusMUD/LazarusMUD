#!/usr/bin/env bash
# SYS-platform-beta/backup-safety (audit gap 40): copy the player-file backups off this computer, so one disk failure
# does not lose the game and its backups together (deploy/guide/index.html#offsite-backups).
#   deploy/backup-offhost.sh <destination>            copy now
#   deploy/backup-offhost.sh --install <destination>  copy now, then every day at 05:00 (a launchd job on a Mac, a
#                                                     systemd user timer on Linux)
#   deploy/backup-offhost.sh --uninstall              stop the daily copy
#   --plain (before <destination>)                     copy the unencrypted backups instead (not recommended)
#   deploy/backup-offhost.sh [--install] --pull <ssh-host>[:<data dir on it>] <local folder>
#                                                     PULL mode, run on the destination computer (for a host that cannot
#                                                     reach you, e.g. a VPS): fetch the host's newest finished backup over
#                                                     ssh and stamp .offhost-last on the host. The data dir defaults to
#                                                     ~/lazarusmud-data there. --install = daily at 05:30 (a launchd job on a
#                                                     Mac, a systemd user timer on Linux; key-file ssh only, no prompts)
#   deploy/backup-offhost.sh --prune-dry-run <folder> print what the retention would delete from <folder>
# Retention (SYS-platform-beta/backup-offhost-versioned): both modes copy only the NEWEST finished backup and never mirror
# or --delete. At the destination the script then keeps the newest copy of each of the 7 most recent days and the newest
# copy of each of the 4 most recent Sundays (UTC, from the file name) and deletes the rest there. Counting days that exist
# (not calendar days) means a long outage never prunes the only copies left.
# SYS-platform-beta/privacy-story (owner s322): what leaves the computer is encrypted by default. The engine keeps an
# age-encrypted twin of every backup in <backups>/offhost/, and this script copies the newest (never its .json report).
# The key is the sysop's, never on this computer (SYS-platform-beta/backup-identity-off-engine; the engine has only its public
# half; deploy/guide/index.html#offsite-backups). Read one back with `age -d -i <key file> <file.db.age> > players.db`, or the CLI's
# `backup decrypt <file.db.age> <out.db> --key-stdin`.
# <destination> is a folder on another disk or a cloud-synced folder (iCloud Drive, Dropbox), or an rsync target
# (user@host:path). After each copy the script writes
# .offhost-last in the backup folder; the console's Server › Backups card reads it ("Copied off this computer 5 h ago").
# LAZARUSMUD_DATA comes from the environment, else ~/lazarusmud-data. Needs rsync. Windows: deploy\windows\backup-offhost.ps1.
# SYS-platform-beta/watchdog-backup-cross-platform: bash (macOS's 3.2 too), so a Linux host needs no zsh.
set -euo pipefail
LABEL=com.lazarusmud.backup-offhost
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
UNIT=lazarusmud-backup-offhost
UNIT_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
DATA=${LAZARUSMUD_DATA:-$HOME/lazarusmud-data}
OS=$(uname -s)
SELF_DIR=$(cd "$(dirname "$0")" && pwd)
SELF=$SELF_DIR/$(basename "$0")
PULL_LABEL=com.lazarusmud.backup-offhost-pull
PULL_PLIST=$HOME/Library/LaunchAgents/$PULL_LABEL.plist
PULL_UNIT=$UNIT-pull

# Retention: names (players-<YYYYMMDD>T<HHMMSS>Z.db[.age]) on stdin, the ones to DELETE on stdout. Pure awk date maths
# (no GNU/BSD date differences). Newest first: the first file of a day is that day's newest.
prune_names() {
  grep -E '^players-[0-9]{8}T[0-9]{6}Z\.db(\.age)?$' | sort -r | awk -v days=7 -v sundays=4 '
    { ymd = substr($0, 9, 8); y = substr(ymd, 1, 4) + 0; m = substr(ymd, 5, 2) + 0; d = substr(ymd, 7, 2) + 0
      if (ymd == lastday) { print; next }          # not the newest of its day
      lastday = ymd; keep = 0
      if (nd < days) { nd++; keep = 1 }
      a = int((14 - m) / 12); yy = y - a; mm = m + 12 * a - 2          # day of week, 0 = Sunday
      dow = (d + yy + int(yy / 4) - int(yy / 100) + int(yy / 400) + int(31 * mm / 12)) % 7
      if (dow == 0 && ns < sundays) { ns++; keep = 1 }
      if (!keep) print }'
}
# prune_dir <folder> [dry]: delete (or only list) what prune_names picks, in a local folder.
prune_dir() {
  local f
  while IFS= read -r f; do
    if [[ ${2:-} == dry ]]; then echo "$f"; else rm -f "$1/$f"; fi
  done < <(ls "$1" | prune_names)
}
# SYS-platform-beta/editor-content-offhost-backup: the world (content.db) goes with the players. The engine keeps a
# snapshot content-r<rev>-<hash12>.db[.age] beside the backups whenever the world changed; each copy below also brings the
# newest $CONTENT_KEEP snapshots the destination lacks (a name holds its content hash, so one is copied once) and keeps the newest
# $CONTENT_KEEP there (by time). A host with no snapshots (a JSON-sourced world, an older engine) copies players only.
# Nothing here fails the players copy. editor-addon-move M2: each snapshot has an editor twin editor-r<rev>-<hash12>.db[.age]
# (the world's editor.db), written with it, so the files counted here are 7 worlds' pairs (an older snapshot has no twin).
CONTENT_KEEP=14
content_names() { grep -E "^(content|editor)-r[0-9]+-[0-9a-f]{12}\.db$1\$" || true; }
# prune_content <folder>: keep the newest $CONTENT_KEEP snapshots in a local folder.
prune_content() {
  local f
  while IFS= read -r f; do if [[ -n $f ]]; then rm -f "$1/$f" "$1/$f.json"; fi; done < <(ls -t "$1" | content_names '(\.age)?' | tail -n +$((CONTENT_KEEP + 1)))
}
# prune_remote <host> <dir>: the same on an ssh target.
# Every remote ls/rm goes through `command` (bash, zsh and fish alike), so the remote user's aliases never apply: s823 a fish host
# with `ls` aliased to eza printed colours and icons, nothing matched a backup name, and the remote prune deleted nothing.
# The rm inside a `while read` loop is `ssh -n`: without it ssh reads the loop's stdin, so only the first name was deleted.
prune_remote() {
  local f
  while IFS= read -r f; do ssh -n -o BatchMode=yes "$1" "command rm -f '$2/$f'"; done < <(ssh -o BatchMode=yes "$1" "command ls -1 '$2'" | prune_names)
}

# relaunch_agent <label> <plist>: (re)load a launchd job. bootout returns before the job is gone, and a bootstrap right after
# fails with "5: Input/output error" (SYS-platform-beta/backup-offhost-launchd-bootout-race; same wait as install.mjs
# relaunchAgent and install-admin-console.sh): wait until launchd forgets the label, then retry a failed bootstrap.
relaunch_agent() {
  local dom i
  dom="gui/$(id -u)"
  launchctl bootout "$dom/$1" 2>/dev/null || true
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    launchctl print "$dom/$1" >/dev/null 2>&1 || break
    sleep 0.5
  done
  for i in 1 2 3; do
    if launchctl bootstrap "$dom" "$2"; then return 0; fi
    if (( i == 3 )); then echo "launchd would not start the job $1 ($2)" >&2; return 1; fi
    sleep 1
  done
}

# A systemd unit: every argument quoted, and % (a specifier) doubled.
q() { local v=${1//\\/\\\\}; v=${v//\"/\\\"}; printf '"%s"' "${v//[%]/%%}"; }
# An ExecStart argument after the program: $ doubled too, or systemd reads it as a variable.
qa() { q "$1" | sed 's/\$/$$/g'; }
# ...then made safe as a sed replacement.
r() { local v=${1//\\/\\\\}; v=${v//&/\\&}; printf '%s' "${v//|/\\|}"; }
# start_timer <unit>: load a systemd user timer whose unit files are in place; linger_note: what it needs after logout.
start_timer() {
  systemctl --user daemon-reload
  systemctl --user enable --now "$1.timer" >/dev/null
}
linger_note() {
  local me=${USER:-$(id -un)}
  if [[ $(loginctl show-user "$me" -p Linger --value 2>/dev/null || echo no) != yes ]]; then
    echo "Note: it runs only while you are logged in. To run it after logout and across reboots: sudo loginctl enable-linger $me"
  fi
}

if [[ ${1:-} == --prune-dry-run ]]; then
  prune_dir "${2:?usage: backup-offhost.sh --prune-dry-run <folder>}" dry
  exit 0
fi

if [[ ${1:-} == --uninstall ]]; then
  if [[ $OS == Darwin ]]; then
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    launchctl bootout "gui/$(id -u)/$PULL_LABEL" 2>/dev/null || true
    rm -f "$PLIST" "$PULL_PLIST"
  else
    for u in "$UNIT" "$PULL_UNIT"; do
      systemctl --user disable --now "$u.timer" 2>/dev/null || true
      rm -f "$UNIT_DIR/$u.service" "$UNIT_DIR/$u.timer"
    done
    systemctl --user daemon-reload
  fi
  echo "daily off-host copy removed"
  exit 0
fi

install=0
plain=0
if [[ ${1:-} == --install ]]; then install=1; shift; fi
if [[ ${1:-} == --plain ]]; then plain=1; shift; fi
if [[ ${1:-} == --pull ]]; then
  REMOTE=${2:?usage: backup-offhost.sh [--install] --pull <ssh-host>[:<data dir>] <local folder>}
  DEST=${3:?usage: backup-offhost.sh [--install] --pull <ssh-host>[:<data dir>] <local folder>}
  HOST=${REMOTE%%:*}; RDATA=lazarusmud-data
  if [[ $REMOTE == *:* ]]; then RDATA=${REMOTE#*:}; fi
  RBK=$RDATA/db/backups
  command -v rsync >/dev/null || { echo "rsync is not installed" >&2; exit 1; }
  mkdir -p "$DEST"
  # BatchMode: never ask for a password or passphrase (a scheduled job cannot answer).
  newest=$(ssh -o BatchMode=yes "$HOST" "command ls -1 '$RBK/offhost'" | grep -E '^players-[0-9]{8}T[0-9]{6}Z\.db\.age$' | sort | tail -1 || true)
  [[ -n $newest ]] || { echo "no finished encrypted backup on $HOST in $RBK/offhost" >&2; exit 1; }
  rsync -a -e "ssh -o BatchMode=yes" "$HOST:$RBK/offhost/$newest" "$DEST/"
  worlds=0
  while IFS= read -r c; do
    if [[ -z $c || -e $DEST/$c ]]; then continue; fi
    if rsync -a -e "ssh -o BatchMode=yes" "$HOST:$RBK/offhost/$c" "$DEST/"; then worlds=$((worlds + 1)); else echo "could not copy the world snapshot $c" >&2; fi
  done < <(ssh -o BatchMode=yes "$HOST" "command ls -1t '$RBK/offhost'" | content_names '\.age' | head -n $CONTENT_KEEP)
  prune_content "$DEST"
  printf '%s\n%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" encrypted | ssh -o BatchMode=yes "$HOST" "cat > '$RBK/.offhost-last'"
  prune_dir "$DEST"
  echo "pulled $newest from $HOST to $DEST ($(ls "$DEST" | grep -c '^players-' || true) kept; $worlds new world snapshot(s))"
  (( install )) || exit 0
  DEST=$(cd "$DEST" && pwd)
  if [[ $OS != Darwin ]]; then
    mkdir -p "$UNIT_DIR"
    sed -e "s|@SCRIPT@|$(r "$(q "$SELF")")|" -e "s|@ARGS@|$(r "--pull $(qa "$REMOTE") $(qa "$DEST")")|" \
      "$SELF_DIR/linux/$PULL_UNIT.service" > "$UNIT_DIR/$PULL_UNIT.service"
    cp "$SELF_DIR/linux/$PULL_UNIT.timer" "$UNIT_DIR/$PULL_UNIT.timer"
    start_timer "$PULL_UNIT"
    echo "daily pull at 05:30 from $HOST to $DEST installed ($UNIT_DIR/$PULL_UNIT.timer; log: journalctl --user -u $PULL_UNIT)"
    linger_note
    exit 0
  fi
  xml() { local a='&amp;' l='&lt;' g='&gt;' v; v=${1//&/"$a"}; v=${v//</"$l"}; v=${v//>/"$g"}; printf '%s' "$v"; }
  mkdir -p "$(dirname "$PULL_PLIST")" "$HOME/Library/Logs"
  cat > "$PULL_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$PULL_LABEL</string>
  <key>ProgramArguments</key><array><string>$(xml "$SELF")</string><string>--pull</string><string>$(xml "$REMOTE")</string><string>$(xml "$DEST")</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>30</integer></dict>
  <key>StandardOutPath</key><string>$(xml "$HOME/Library/Logs/lazarusmud-backup-pull.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$HOME/Library/Logs/lazarusmud-backup-pull.log")</string>
</dict></plist>
EOF
  relaunch_agent "$PULL_LABEL" "$PULL_PLIST"
  echo "daily pull at 05:30 from $HOST to $DEST installed ($PULL_PLIST; log ~/Library/Logs/lazarusmud-backup-pull.log)"
  exit 0
fi
DEST=${1:?usage: backup-offhost.sh [--install] [--plain] <destination> | --uninstall}
SRC=$DATA/db/backups
[[ -d $SRC ]] || { echo "no backup folder at $SRC (set LAZARUSMUD_DATA)" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync is not installed" >&2; exit 1; }

if (( plain )); then
  # Only finished backups: never the marker, and never a -wal/-shm a check left beside one.
  newest=$(ls "$SRC" | grep -E '^players-[0-9]{8}T[0-9]{6}Z\.db$' | sort | tail -1 || true)
  [[ -n $newest ]] || { echo "no finished backup in $SRC" >&2; exit 1; }
  rsync -a "$SRC/$newest" "$DEST/"
  csrc=$SRC; csuffix=''
  mode=plain
else
  [[ -d $SRC/offhost ]] || { echo "no encrypted copies at $SRC/offhost yet: the engine makes them with its next backup" >&2; exit 1; }
  # Only finished twins (the engine writes .part files first, then renames).
  newest=$(ls "$SRC/offhost" | grep -E '^players-[0-9]{8}T[0-9]{6}Z\.db\.age$' | sort | tail -1 || true)
  [[ -n $newest ]] || { echo "no finished encrypted backup in $SRC/offhost" >&2; exit 1; }
  rsync -a "$SRC/offhost/$newest" "$DEST/"
  csrc=$SRC/offhost; csuffix='\.age'
  mode=encrypted
  # Plain copies an earlier version left there go now; a remote target is cleared by hand.
  if [[ $DEST != *:* ]]; then rm -f "$DEST"/players-*Z.db; fi
fi
# The world snapshots (editor-content-offhost-backup): --ignore-existing copies each one once; never fails the copy.
worlds=$(ls -t "$csrc" | content_names "$csuffix" | head -n $CONTENT_KEEP)
if [[ -n $worlds ]]; then
  (cd "$csrc" && printf '%s\n' $worlds | rsync -a --ignore-existing --files-from=- ./ "$DEST/") || echo "could not copy the world snapshots" >&2
fi
# Retention at the destination only (7 days + 4 Sundays; the newest $CONTENT_KEEP world snapshots).
if [[ $DEST == *:* ]]; then
  prune_remote "${DEST%%:*}" "${DEST#*:}"
  while IFS= read -r f; do if [[ -n $f ]]; then ssh -n -o BatchMode=yes "${DEST%%:*}" "command rm -f '${DEST#*:}/$f'"; fi; done < <(ssh -o BatchMode=yes "${DEST%%:*}" "command ls -1t '${DEST#*:}'" | content_names '(\.age)?' | tail -n +$((CONTENT_KEEP + 1)))
else
  prune_dir "$DEST"; prune_content "$DEST"
fi
# The console's Server › Backups card reads the time; the privacy notice reads the mode.
printf '%s\n%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$mode" > "$SRC/.offhost-last"
echo "copied $newest ($mode) to $DEST"

(( install )) || exit 0
# The scheduled job needs the whole path of a local folder (an rsync target stays as given).
if [[ $DEST != *:* && $DEST != /* ]]; then DEST=$(cd "$DEST" && pwd); fi
mkdir -p "$DATA/db/logs"
if [[ $OS == Darwin ]]; then
  # Quoted replacements: bash 5.2 reads a bare & there as the matched text.
  xml() { local a='&amp;' l='&lt;' g='&gt;' v; v=${1//&/"$a"}; v=${v//</"$l"}; v=${v//>/"$g"}; printf '%s' "$v"; }
  plainArg=""
  if (( plain )); then plainArg="<string>--plain</string>"; fi
  mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$(xml "$SELF")</string>$plainArg<string>$(xml "$DEST")</string></array>
  <key>EnvironmentVariables</key><dict><key>LAZARUSMUD_DATA</key><string>$(xml "$DATA")</string></dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardErrorPath</key><string>$(xml "$DATA/db/logs/backup-offhost.err")</string>
</dict></plist>
EOF
  relaunch_agent "$LABEL" "$PLIST"
  echo "daily copy at 05:00 to $DEST installed ($PLIST)"
else
  args=$(qa "$DEST")
  if (( plain )); then args="--plain $args"; fi
  mkdir -p "$UNIT_DIR"
  sed -e "s|@DATA@|$(r "$(q "LAZARUSMUD_DATA=$DATA")")|" -e "s|@SCRIPT@|$(r "$(q "$SELF")")|" -e "s|@ARGS@|$(r "$args")|" \
    -e "s|@LOG@|$(r "${DATA//[%]/%%}/db/logs/backup-offhost.err")|" "$SELF_DIR/linux/$UNIT.service" > "$UNIT_DIR/$UNIT.service"
  cp "$SELF_DIR/linux/$UNIT.timer" "$UNIT_DIR/$UNIT.timer"
  start_timer "$UNIT"
  echo "daily copy at 05:00 to $DEST installed ($UNIT_DIR/$UNIT.timer)"
  linger_note
fi
