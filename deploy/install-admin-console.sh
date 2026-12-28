#!/bin/zsh
# SYS-platform-beta/admin-console-launcher: makes the admin console always on and one click away.
#   1. a launchd job (com.lazarusmud.admin-console) keeps it running on 127.0.0.1:<port> from login on (ADMIN_CONSOLE_PORT
#      in the watchdog.env, default 3600);
#   2. "LazarusMUD Admin" in ~/Applications (Spotlight finds it) signs you in: it reads the token at click time, starts
#      the job if it isn't answering, and opens the sign-in link. The sign-in lasts 30 days and survives restarts.
# Usage: deploy/install-admin-console.sh [watchdog.env]   (run again after moving the repo or the data folder)
#   With no path it finds the settings itself: the file the installed job already uses, else $LAZARUSMUD_DATA/watchdog.env,
#   else ~/lazarusmud-data/watchdog.env (the installer's default data folder).
# Uninstall: launchctl bootout gui/$(id -u)/com.lazarusmud.admin-console; rm ~/Library/LaunchAgents/com.lazarusmud.admin-console.plist
#            and the app. Rotate the sign-in: delete admin-console.token and admin-console.session, then restart the job.
set -eu
REPO=${0:A:h:h}
LABEL=com.lazarusmud.admin-console
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
APP="$HOME/Applications/LazarusMUD Admin.app"

ENV_FILE=${1:-}
if [[ -z $ENV_FILE ]]; then
  tried=()
  [[ -f $PLIST ]] && tried+=("$(/usr/libexec/PlistBuddy -c 'Print :ProgramArguments:1' "$PLIST" 2>/dev/null || true)")
  [[ -n ${LAZARUSMUD_DATA:-} ]] && tried+=("$LAZARUSMUD_DATA/watchdog.env")
  tried+=("$HOME/lazarusmud-data/watchdog.env")
  for f in $tried; do [[ -n $f && -f $f ]] && { ENV_FILE=$f; break; }; done
  [[ -n $ENV_FILE ]] || {
    print -u2 "Can't find your console settings (watchdog.env). Looked for:"
    for f in $tried; do [[ -n $f ]] && print -u2 "  $f"; done
    print -u2 "If you haven't installed LazarusMUD yet, run the installer: node deploy/install.mjs"
    print -u2 "If your data folder is somewhere else, run: deploy/install-admin-console.sh <data folder>/watchdog.env"
    exit 1
  }
  print "Using the settings in $ENV_FILE"
fi
[[ -f $ENV_FILE ]] || { print -u2 "No such file: $ENV_FILE"; exit 1; }
ENV_FILE=${ENV_FILE:A}

# The same lookups as admin/console.ts: the token sits next to WATCHDOG_STATE unless ADMIN_CONSOLE_TOKEN_FILE says otherwise.
STATE=$(set -a; source "$ENV_FILE"; print -r -- "${WATCHDOG_STATE:-}")
TOKEN_OVERRIDE=$(set -a; source "$ENV_FILE"; print -r -- "${ADMIN_CONSOLE_TOKEN_FILE:-}")
PORT=$(set -a; source "$ENV_FILE"; print -r -- "${ADMIN_CONSOLE_PORT:-3600}")
[[ $PORT == <1024-65535> ]] || { print -u2 "ADMIN_CONSOLE_PORT in $ENV_FILE must be a number from 1024 to 65535"; exit 1; }
[[ -n $STATE ]] || { print -u2 "WATCHDOG_STATE is not set in $ENV_FILE"; exit 1; }
STATE_DIR=${STATE:A:h}
TOKEN_FILE=${TOKEN_OVERRIDE:-$STATE_DIR/admin-console.token}
LOG=$STATE_DIR/admin-console.log

# Stop a console started by hand, so the job can take the port. Anything else on the port is left alone. lsof sees only
# this user's programs, so a port that still answers with none listed belongs to another user's program.
taken() {
  print -u2 "Another program already uses port $PORT${1:+: $1}."
  print -u2 "Pick a free port, put ADMIN_CONSOLE_PORT=<port> in $ENV_FILE, and run this again."
  exit 1
}
pids=(${(f)"$(lsof -tiTCP:$PORT -sTCP:LISTEN 2>/dev/null || true)"})
for pid in $pids; do
  [[ $(ps -o command= -p $pid 2>/dev/null) == *admin/console.ts* ]] || taken "$(ps -o comm= -p $pid 2>/dev/null)"
done
(( $#pids )) && kill $pids 2>/dev/null || true
(( $#pids )) || ! nc -z 127.0.0.1 $PORT 2>/dev/null || taken

mkdir -p "${PLIST:h}" "${APP:h}"
sed -e "s|@REPO@|$REPO|g" -e "s|@ENV_FILE@|$ENV_FILE|g" -e "s|@LOG@|$LOG|g" "$REPO/deploy/$LABEL.plist" > "$PLIST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# bootout returns before the job is gone, and a bootstrap right after fails with "5: Input/output error"
# (SYS-platform-beta/installer-console-step-old-console, s755): wait until launchd forgets the label, then retry a failed bootstrap.
for _ in {1..20}; do launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done
for try in 1 2 3; do
  launchctl bootstrap "gui/$(id -u)" "$PLIST" && break
  (( try < 3 )) || { print -u2 "launchd would not start the console job ($PLIST)."; exit 1; }
  sleep 1
done

for _ in {1..30}; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)
  [[ $code == 401 || $code == 200 ]] && break
  sleep 1
done
[[ ${code:-} == 401 || ${code:-} == 200 ]] || { print -u2 "The console didn't answer on :$PORT; see $LOG"; exit 1; }

# The app: AppleScript, so it needs no Terminal window. The token is read when it's clicked, so a rotation needs no reinstall.
SCRIPT=$(mktemp -t lazarusmud-admin).applescript
cat > "$SCRIPT" <<EOF
on run
	set tokenFile to "$TOKEN_FILE"
	set consoleUrl to "http://127.0.0.1:$PORT"
	try
		do shell script "curl -s -o /dev/null --max-time 2 " & consoleUrl & "/"
	on error
		do shell script "launchctl kickstart gui/\$(id -u)/$LABEL || true"
		repeat 20 times
			try
				do shell script "curl -s -o /dev/null --max-time 1 " & consoleUrl & "/"
				exit repeat
			end try
			delay 0.5
		end repeat
	end try
	try
		set tok to do shell script "cat " & quoted form of tokenFile
	on error
		display dialog "LazarusMUD Admin can't find its sign-in token at " & tokenFile & ". Run deploy/install-admin-console.sh again (deploy/guide/index.html#console-install)." buttons {"OK"} default button 1 with icon caution
		return
	end try
	open location consoleUrl & "/login?token=" & tok
end run
EOF
rm -rf "$APP"
osacompile -o "$APP" "$SCRIPT"
rm -f "$SCRIPT"

print "Admin console: always on at http://127.0.0.1:$PORT (job $LABEL, log $LOG)"
print "Sign in: open \"LazarusMUD Admin\" (Spotlight, or ~/Applications). It keeps you signed in for 30 days; bookmark the page."
