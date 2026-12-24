#!/usr/bin/env bash
# SYS-platform-beta/installer-tool-install: the tools LazarusMUD needs on Ubuntu or Debian, from their makers' own apt
# repositories: Docker Engine (download.docker.com) and Node.js (deb.nodesource.com) on the major version in .nvmrc, plus
# pnpm at the version the engine image uses, and build-essential (pnpm install compiles better-sqlite3). Ubuntu's own
# nodejs is too old (22 on 26.04). Adds you to the docker group.
# Usage (from the repo root):  sudo deploy/linux/install-prereqs.sh             install, or repair, the tools
#                              sudo deploy/linux/install-prereqs.sh --only node,pnpm   only these (git, node, pnpm, docker)
#                              sudo deploy/linux/install-prereqs.sh --remove    remove only what it installed, after a warning
#                              deploy/linux/install-prereqs.sh --dry-run [--remove]   print the actions, take none
# Run it with sudo from your own user (not a root shell): it adds that user ($SUDO_USER) to the docker group.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
DOCKER_PKGS=(docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin)
KEYS=/etc/apt/keyrings
DOCKER_SRC=/etc/apt/sources.list.d/docker.sources
NODE_SRC=/etc/apt/sources.list.d/nodesource.sources
NODE_PIN=/etc/apt/preferences.d/nodesource
# better-sqlite3 (the console and watchdog run on the host) has no prebuilt binary for every Node/arch, so pnpm install
# compiles it: make, a C++ compiler and python3.
BUILD_PKGS=(build-essential python3)
# Every package this script's apt runs added (the named ones and all their dependencies). --remove purges exactly these,
# never a blanket autoremove: that would also take packages that were already orphaned before (s385 removed pollinate).
ADDED=/var/lib/lazarusmud-prereqs/added

remove=0 dry=0 only=git,node,pnpm,docker
args=("$@")
while (( $# )); do
  case $1 in
    --only) only=${2:-}; shift ;;
    --remove) remove=1 ;;
    --dry-run) dry=1 ;;
    -h|--help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option $1 (use --only, --remove, --dry-run, --help)" >&2; exit 2 ;;
  esac
  shift || break
done
[[ $only =~ ^(git|node|pnpm|docker)(,(git|node|pnpm|docker))*$ ]] || { echo "--only takes git, node, pnpm or docker, with commas between them." >&2; exit 2; }
want() { [[ ,$only, == *",$1,"* ]]; }
# The versions come from the game files; --remove needs neither, so it also runs from a lone copy of this script.
if (( ! remove )); then
  NODE_VERSION=$(tr -d ' \nv' < "$REPO/.nvmrc" 2>/dev/null || true)
  PNPM_VERSION=$(sed -n 's/^RUN npm install -g pnpm@\([0-9.]*\).*/\1/p' "$REPO/deploy/Dockerfile.engine" 2>/dev/null || true)
  [[ -n $NODE_VERSION && -n $PNPM_VERSION ]] ||
    { echo "Could not read the Node or pnpm version from $REPO/.nvmrc and deploy/Dockerfile.engine. Run this from the game files." >&2; exit 1; }
  NODE_MAJOR=${NODE_VERSION%%.*}
fi

run() { if (( dry )); then printf '  [dry run] would run: %s\n' "$*"; else "$@"; fi; }
write() { # write <file> <mode>; text on stdin
  if (( dry )); then printf '  [dry run] would write %s:\n' "$1"; sed 's/^/    /'; else cat > "$1"; chmod "$2" "$1"; fi
}
if (( ! dry )); then
  [[ $(id -u) == 0 ]] || { echo "Run this with sudo: sudo $0 ${args[*]:-}" >&2; exit 1; }
  [[ -n ${SUDO_USER:-} && $SUDO_USER != root ]] || { echo "Run it with sudo from your own user, not from a root shell." >&2; exit 1; }
fi
TARGET=${SUDO_USER:-$(id -un)}
. /etc/os-release
[[ ${ID:-} == ubuntu || ${ID:-} == debian ]] || { echo "This script is for Ubuntu or Debian (this is ${PRETTY_NAME:-unknown})." >&2; exit 1; }

if (( remove )); then
  # Owner s389: remove only what this script installed, and only after a warning nobody can miss. Docker, Node.js and
  # pnpm are shared tools: purging one that was here before, or that the sysop now uses for something else, breaks it.
  DIR=$(dirname "$ADDED")
  if [[ ! -f $ADDED ]]; then
    echo "There is no record that this script installed anything here ($ADDED), so it removes nothing."
    echo "To remove Docker, Node.js or pnpm yourself, follow the manual list: deploy/guide/index.html#remove-tools"
    exit 1
  fi
  read -r -a recorded < "$ADDED"
  has() { local p; for p in "${recorded[@]}"; do [[ $p == "$1" ]] && return 0; done; return 1; }
  ours_docker=0; has docker-ce && ours_docker=1
  ours_node=0; has nodejs && ours_node=1
  ours_pnpm=0; [[ -f $DIR/pnpm-added ]] && ours_pnpm=1
  installed=()   # recorded packages still on disk (apt refuses the whole list if one name is unknown)
  for p in "${recorded[@]}"; do
    st=$(dpkg-query -W -f '${db:Status-Abbrev}' "$p" 2>/dev/null || true)   # 2nd letter: n = not on disk at all
    [[ -n $st && ${st:1:1} != n ]] && installed+=("$p")
  done
  others=()
  for p in "${installed[@]}"; do case $p in docker-ce|nodejs) ;; *) others+=("$p") ;; esac; done

  echo
  echo "####################################################################################"
  echo "##                                                                                ##"
  echo "##   WARNING: THIS REMOVES SOFTWARE FROM THE WHOLE COMPUTER, NOT JUST THE GAME.   ##"
  echo "##   Anything else on this computer that uses it will stop working.               ##"
  echo "##                                                                                ##"
  echo "####################################################################################"
  echo
  echo "This script installed these, and they will be removed:"
  if (( ours_docker )); then
    echo "  - Docker Engine, and with it EVERY Docker container, image and volume on this computer (/var/lib/docker),"
    echo "    whoever made them. The docker group goes too."
    if command -v docker >/dev/null 2>&1; then
      mapfile -t foreign_c < <(docker ps -a --format '{{.Names}}' 2>/dev/null | grep -v '^lazarusmud-' || true)
      mapfile -t foreign_i < <(docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null |
        grep -v -E '^(lazarusmud-engine|caddy|cloudflare/cloudflared|alpine):' || true)
      mapfile -t vols < <(docker volume ls -q 2>/dev/null | grep -v '^lazarusmud' || true)
      if (( ${#foreign_c[@]} + ${#foreign_i[@]} + ${#vols[@]} )); then
        echo "    !! Docker holds things that are not LazarusMUD's. They will be deleted too:"
        for x in "${foreign_c[@]:0:10}"; do echo "         container: $x"; done
        for x in "${foreign_i[@]:0:10}"; do echo "         image: $x"; done
        for x in "${vols[@]:0:10}"; do echo "         volume: $x"; done
        (( ${#foreign_c[@]} > 10 || ${#foreign_i[@]} > 10 || ${#vols[@]} > 10 )) && echo "         ...and more."
      fi
    fi
  fi
  if (( ours_node )); then
    echo "  - Node.js (and npm)."
    if [[ -d /usr/lib/node_modules ]]; then
      mapfile -t globals < <(ls /usr/lib/node_modules 2>/dev/null | grep -v -x -E 'npm|pnpm|corepack' || true)
      (( ${#globals[@]} )) && echo "    !! These global npm tools go with it: ${globals[*]}"
    fi
  fi
  (( ours_pnpm )) && echo "  - pnpm."
  (( ${#others[@]} )) && echo "  - ${#others[@]} other packages that came with them: ${others[*]}" | fold -s -w 116 | sed '2,$s/^/    /'
  (( ours_docker || ours_node || ours_pnpm || ${#others[@]} )) || echo "  (nothing: everything it installed is already gone)"
  echo
  echo "If you use any of these for anything else, stop now. Remove only what you do not need, by hand:"
  echo "  deploy/guide/index.html#remove-tools"
  echo "Tools that were already here before LazarusMUD are not on this list, and stay."
  echo
  if (( ! dry )); then
    read -r -p "Type remove to remove all of the above, or press Enter to stop: " answer || answer=
    [[ $answer == remove ]] || { echo "Stopped. Nothing was removed."; exit 1; }
  fi

  if (( ours_docker )); then run systemctl disable --now docker.service docker.socket containerd.service 2>/dev/null || true; fi
  if (( ours_pnpm )); then
    # npm -g installs pnpm outside any package, so remove it before npm goes with the nodejs package.
    # Its commands (pnpm, pnpx, pn, pnx, ...) are links into its folder; remove every one, whatever the version named them.
    while IFS= read -r l; do run rm -f "$l"; done < <(find /usr/bin /usr/local/bin -maxdepth 1 -lname '*node_modules/pnpm/*' 2>/dev/null)
    run rm -rf /usr/lib/node_modules/pnpm
  fi
  if (( ${#installed[@]} )); then run apt-get purge -y "${installed[@]}"; fi
  if (( ours_node )); then
    if [[ -d /usr/lib/node_modules ]]; then run rmdir --ignore-fail-on-non-empty /usr/lib/node_modules; fi
    run rm -f "$NODE_SRC" "$NODE_PIN" "$KEYS/nodesource.gpg"
  fi
  if (( ours_docker )); then
    run rm -rf /var/lib/docker /var/lib/containerd /etc/docker /run/docker.sock /opt/containerd
    run rm -f "$DOCKER_SRC" "$KEYS/docker.asc"
    if getent group docker >/dev/null; then run groupdel docker; fi
  fi
  run rm -rf "$DIR"
  run apt-get update -qq
  if (( ours_docker )); then echo "Done. Sign out and back in so your groups no longer list docker."; else echo "Done."; fi
  exit 0
fi

names=()
want git && names+=("git")
want node && names+=("Node.js $NODE_MAJOR (newest)")
want pnpm && names+=("pnpm $PNPM_VERSION")
want docker && names+=("Docker Engine")
list=$(printf ', %s' "${names[@]}")
echo "Installing ${list:2} for $TARGET on ${PRETTY_NAME:-this system}."
pkgs_now() { dpkg-query -W -f '${db:Status-Abbrev} ${Package}\n' | awk '$1 == "ii" { print $2 }' | sort; }
before=$(pkgs_now)
run apt-get update -qq
run apt-get install -y -qq ca-certificates curl gnupg
run install -m 0755 -d "$KEYS"
pkgs=()
want git && pkgs+=(git)
if want docker; then
pkgs+=("${DOCKER_PKGS[@]}")
run curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o "$KEYS/docker.asc"
run chmod a+r "$KEYS/docker.asc"
write "$DOCKER_SRC" 644 <<EOF
Types: deb
URIs: https://download.docker.com/linux/$ID
Suites: $VERSION_CODENAME
Components: stable
Signed-By: $KEYS/docker.asc
EOF
fi
if want node; then
pkgs+=(nodejs)
if (( dry )); then echo "  [dry run] would write $KEYS/nodesource.gpg (NodeSource's key, dearmored)"
else curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o "$KEYS/nodesource.gpg"; chmod a+r "$KEYS/nodesource.gpg"; fi
write "$NODE_SRC" 644 <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_$NODE_MAJOR.x
Suites: nodistro
Components: main
Signed-By: $KEYS/nodesource.gpg
EOF
# SYS-platform-beta/node-pin-updates (owner s467: pin the major only): keep Node on the .nvmrc major from NodeSource, so apt
# brings its security releases, and Ubuntu's older nodejs never wins. scripts/prod-smoke.sh checks the major (and not older).
write "$NODE_PIN" 644 <<EOF
Package: nodejs
Pin: version $NODE_MAJOR.*
Pin-Priority: 1001
EOF
fi
if want node || want pnpm; then pkgs+=("${BUILD_PKGS[@]}"); fi
run apt-get update -qq
run apt-get install -y -qq --allow-downgrades "${pkgs[@]}"
# Remember what was not here before (a rerun adds to the record), so --remove takes off exactly that.
if (( dry )); then echo "  [dry run] would record in $ADDED every package the lines above added"
else
  new=$(comm -13 <(printf '%s\n' "$before") <(pkgs_now))
  install -d -m 0755 "$(dirname "$ADDED")"
  old=$(cat "$ADDED" 2>/dev/null || true)   # read first: the > below empties the file before the pipe would read it
  printf '%s\n' $old $new | sort -u | paste -sd ' ' - > "$ADDED"
  # A root-owned copy of this script beside the record: uninstall.sh --everything deletes the game files, then names this
  # copy for --remove. Root owns it, so no other user can change what sudo runs (never a /tmp path). --remove deletes it.
  install -m 0755 -o root -g root "$0" "$(dirname "$ADDED")/install-prereqs.sh"
fi
if want pnpm; then
  # Note whether pnpm is new, so --remove takes it only if this script put it here (noted once the install worked).
  new_pnpm=0
  if [[ ! -e /usr/lib/node_modules/pnpm ]] && ! command -v pnpm >/dev/null 2>&1; then new_pnpm=1; fi
  # A throwaway npm cache, so nothing is left in /root/.npm.
  npmcache=$(mktemp -d); run npm install -g --no-fund --no-audit --cache "$npmcache" "pnpm@$PNPM_VERSION"; rm -rf "$npmcache"
  if (( new_pnpm && ! dry )); then touch "$(dirname "$ADDED")/pnpm-added"; fi
fi
if want docker; then run usermod -aG docker "$TARGET"; fi
if (( ! dry )); then
  echo
  got=()
  want git && got+=("$(git --version)")
  want node && got+=("Node.js $(node --version)")
  want pnpm && got+=("pnpm $(pnpm --version)")
  want docker && got+=("$(docker --version)")
  list=$(printf ', %s' "${got[@]}")
  echo "Installed: ${list:2}."
  want docker || exit 0
  echo "Close EVERY session of $TARGET (each ssh window, and any console in your host's web panel), then sign in again,"
  echo "so $TARGET can use Docker without sudo. Check with: docker info"
  echo "Background jobs keep the old groups until all sessions end. If linger is already on, also run:"
  echo "  sudo systemctl restart user@$(id -u "$TARGET")"
fi
