#!/usr/bin/env bash
# SYS-platform-beta/installer-tool-install: the first step on a Mac or Linux computer that may have no Node.js yet, which
# the installer itself needs. It offers Node.js (the version in .nvmrc), then the installer checks and offers the rest.
# Usage (from the game folder):  deploy/get-tools.sh
# It shows each command and asks before it runs. With --yes, or without a terminal, it installs nothing.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
yes=0
for a in "$@"; do
  case $a in
    --yes|-y) yes=1 ;;
    -h|--help) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option $a (use --yes, --help)" >&2; exit 2 ;;
  esac
done
VERSION=$(tr -d ' \r\nv' < "$REPO/.nvmrc")
[[ $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Could not read the Node.js version from $REPO/.nvmrc." >&2; exit 1; }
MAJOR=${VERSION%%.*}
AGAIN="Open a new terminal, go to $REPO and run: deploy/get-tools.sh"

# A Node.js from 16 on can run the installer, which says if it is too old for the game and offers the right one.
runs() { command -v node >/dev/null 2>&1 && [[ $(node -p 'process.versions.node.split(".")[0] >= 16' 2>/dev/null) == true ]]; }
go_on() { if (( yes )); then exec node "$REPO/deploy/install.mjs" --tools --yes; else exec node "$REPO/deploy/install.mjs" --tools; fi; }
runs && go_on

plain() {
  echo
  echo "  Problem: Node.js is missing or too old. Install Node.js $MAJOR ($VERSION or newer) from nodejs.org."
  echo
  echo "Fix the above, then run this again. Details: deploy/guide/index.html#install-prereqs"
  exit 1
}
if command -v node >/dev/null 2>&1; then echo "Node.js $(node --version 2>/dev/null || true) at $(command -v node) is too old."
else echo "Node.js is not installed. The installer needs it."; fi

# A version manager that is already here comes first: a second Node.js beside it would confuse both.
os_id=$(. /etc/os-release 2>/dev/null && echo "${ID:-}" || true)
cmd=
if [[ -s ${NVM_DIR:-$HOME/.nvm}/nvm.sh ]]; then cmd=". \"\${NVM_DIR:-\$HOME/.nvm}/nvm.sh\" && nvm install $VERSION && nvm alias default $VERSION"
elif command -v fnm >/dev/null 2>&1; then cmd="fnm install $VERSION && fnm default $VERSION"
elif command -v volta >/dev/null 2>&1; then cmd="volta install node@$VERSION"
elif [[ $(uname) == Darwin ]]; then
  if command -v brew >/dev/null 2>&1; then cmd="brew install node@$MAJOR && brew link --force node@$MAJOR"; fi
elif [[ $os_id == ubuntu || $os_id == debian ]] && command -v apt-get >/dev/null 2>&1; then
  cmd="sudo $(printf %q "$REPO/deploy/linux/install-prereqs.sh") --only node"
fi
[[ -n $cmd ]] || plain
echo "This command installs it:"
echo "    $cmd"
if (( yes )) || [[ ! -t 0 ]]; then
  echo "Nothing was installed. To be asked, run this in a terminal without --yes."
  plain
fi
read -r -p "  Install Node.js now? (y/N): " answer || answer=
case $answer in y|Y|yes|Yes|YES) ;; *) plain ;; esac
bash -c "$cmd" || { echo "  Node.js was not installed."; plain; }
hash -r
if runs; then go_on; fi
echo
echo "Node.js is installed, but this terminal does not find it yet. $AGAIN"
exit 1
