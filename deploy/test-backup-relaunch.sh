#!/usr/bin/env bash
# Test of backup-offhost.sh --install, on macOS and (the last part) Linux (SYS-platform-beta/backup-offhost-launchd-bootout-race): a fake launchctl
# that still knows the job for two `print`s after bootout and fails the first bootstrap with "5: Input/output error", as
# launchd does when bootstrap follows bootout at once. The install must wait the job out, retry, and say it installed;
# a bootstrap that never works fails the install. Fake uname/sleep/rsync/ssh on PATH, HOME in a temp folder. bash 3.2.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fail=0
check() { if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: got '$2' want '$3'"; fail=1; fi; }
mkdir -p "$T/bin" "$T/home" "$T/data/db/backups/offhost" "$T/dest" "$T/pull"
: > "$T/data/db/backups/offhost/players-20261122T130500Z.db.age"
cat > "$T/bin/launchctl" <<'L'
#!/usr/bin/env bash
echo "$1" >> "$FAKE/log"
n() { local c; c=$(cat "$FAKE/$1" 2>/dev/null || echo 0); echo $((c + 1)) > "$FAKE/$1"; echo $((c + 1)); }
case $1 in
  bootout) rm -f "$FAKE/prints" "$FAKE/boots"; exit 0 ;;
  print) (( $(n prints) <= 2 )) && exit 0; exit 113 ;;
  bootstrap) k=$(n boots); (( k > ${FAKE_BOOT_FAILS:-1} )) && exit 0; echo "Bootstrap failed: 5: Input/output error" >&2; exit 5 ;;
esac
L
printf '#!/bin/sh\necho Darwin\n' > "$T/bin/uname"
printf '#!/bin/sh\nexit 0\n' > "$T/bin/sleep"
printf '#!/bin/sh\nexit 0\n' > "$T/bin/rsync"
printf '#!/bin/sh\ncase "$*" in *" ls "*) echo players-20261122T130500Z.db.age ;; *) cat >/dev/null ;; esac\n' > "$T/bin/ssh"
chmod +x "$T/bin/"*
run() { : > "$T/log"; FAKE=$T FAKE_BOOT_FAILS=$1 HOME=$T/home LAZARUSMUD_DATA=$T/data PATH="$T/bin:$PATH" "$HERE/backup-offhost.sh" "${@:2}" > "$T/out" 2>&1; }
calls() { tr '\n' ' ' < "$T/log"; }

run 1 --install "$T/dest" && st=0 || st=$?
check "push: exit" "$st" "0"
check "push: waits out the job, retries the bootstrap" "$(calls)" "bootout print print print bootstrap bootstrap "
check "push: says installed" "$(grep -c '^daily copy at 05:00' "$T/out")" "1"
check "push: plist written" "$(ls "$T/home/Library/LaunchAgents")" "com.lazarusmud.backup-offhost.plist"

run 1 --install --pull host:data "$T/pull" && st=0 || st=$?
check "pull: exit" "$st" "0"
check "pull: waits out the job, retries the bootstrap" "$(calls)" "bootout print print print bootstrap bootstrap "
check "pull: says installed" "$(grep -c '^daily pull at 05:30' "$T/out")" "1"

run 9 --install "$T/dest" && st=0 || st=$?
check "never starts: fails" "$([[ $st != 0 ]] && echo yes)" "yes"
check "never starts: three tries" "$(grep -c bootstrap "$T/log")" "3"
check "never starts: says so, not installed" "$(grep -c 'launchd would not start' "$T/out"):$(grep -c '^daily copy' "$T/out" || true)" "1:0"
# SYS-platform-beta/backup-pull-linux-install. Risk: the timer on a Linux destination is not installed, or its command line is
# misread (a space, % or $ in a folder), so the only copy off the server silently stops. Fake uname/systemctl/loginctl.
printf '#!/bin/sh\necho Linux\n' > "$T/bin/uname"
printf '#!/bin/sh\necho "$*" >> "$FAKE/log"\n' > "$T/bin/systemctl"
printf '#!/bin/sh\necho "${FAKE_LINGER:-no}"\n' > "$T/bin/loginctl"
chmod +x "$T/bin/"*
export XDG_CONFIG_HOME=$T/config
U=$T/config/systemd/user
P=lazarusmud-backup-offhost-pull
run 0 --install --pull 'host:my data' "$T/pull 5% \$x" && st=0 || st=$?
check "linux pull: exit" "$st" "0"
check "linux pull: loads and starts its timer" "$(cat "$T/log")" "--user daemon-reload
--user enable --now $P.timer"
check "linux pull: the same pull, quoted for systemd" "$(grep '^ExecStart=' "$U/$P.service")" \
  "ExecStart=\"$HERE/backup-offhost.sh\" --pull \"host:my data\" \"$(cd "$T" && pwd)/pull 5%% \$\$x\""
check "linux pull: daily at 05:30, caught up after a day off" "$(grep -cE '^(OnCalendar=\*-\*-\* 05:30:00|Persistent=true)$' "$U/$P.timer")" "2"
check "linux pull: says installed, and what logout needs" "$(grep -c '^daily pull at 05:30' "$T/out"):$(grep -c 'enable-linger' "$T/out")" "1:1"
export FAKE_LINGER=yes
run 0 --install "$T/dest" && st=0 || st=$?
check "linux push: exit, no logout note, its own timer" "$st:$(grep -c 'enable-linger' "$T/out" || true):$(tail -1 "$T/log")" "0:0:--user enable --now lazarusmud-backup-offhost.timer"
check "linux push: command" "$(grep '^ExecStart=' "$U/lazarusmud-backup-offhost.service")" "ExecStart=\"$HERE/backup-offhost.sh\" \"$T/dest\""
if command -v systemd-analyze >/dev/null; then
  systemd-analyze verify --user "$U/$P.service" "$U/$P.timer" > "$T/out" 2>&1 && st=0 || st=$?
  check "linux pull: systemd accepts the units" "$st" "0"
fi
run 0 --uninstall && st=0 || st=$?
check "linux uninstall: both timers gone" "$st:$(ls "$U")" "0:"

(( fail == 0 )) && echo "PASS" || { cat "$T/out"; echo "FAILED"; exit 1; }
