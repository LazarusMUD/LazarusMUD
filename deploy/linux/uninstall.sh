#!/usr/bin/env bash
# SYS-platform-beta/installer-uninstall: undo `node deploy/install.mjs` on a Linux computer. Without --go it only prints
# what it would do. Run it from the game files' folder as the user that installed (not with sudo).
#
#   deploy/linux/uninstall.sh                 show the plan; change nothing
#   deploy/linux/uninstall.sh --go            stop and remove the game: the background jobs, the lazarusmud-admin command,
#                                             the terminal-profile line, the Docker containers, network, volume and images,
#                                             and deploy/.env (it holds the tunnel token). Keeps your data folder and these
#                                             game files, so  node deploy/install.mjs  can put it all back.
#   deploy/linux/uninstall.sh --go --everything
#                                             also delete the data folder (players, backups, the backup key, settings, your
#                                             copied game data), this folder of game files, the files beside it of the
#                                             releases this install ran (lazarusmud-engine-v*.tar, lazarusmud-client-v*.tar.gz)
#                                             and the helper image. You type the data folder's name to confirm. There is no
#                                             undo: copy anything you want to keep first.
# What something else on this computer uses, or may use, stays: Docker images, other release files, the downloads pnpm and
# node-gyp share between projects, and ~/.docker. A line says so, and how to clear it.
# Options: --data DIR (default: read from the watchdog job, else ~/lazarusmud-data), --project NAME (default lazarusmud).
# Docker, Node.js and pnpm themselves stay; the last lines printed say how to remove what install-prereqs.sh added.
set -euo pipefail
USER=${USER:-$(id -un)}
REPO=$(cd "$(dirname "$0")/../.." && pwd)
DEPLOY=$REPO/deploy
UNIT_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
UNITS=(lazarusmud-watchdog.timer lazarusmud-watchdog.service lazarusmud-admin-console.service
  lazarusmud-backup-offhost.timer lazarusmud-backup-offhost.service
  lazarusmud-backup-offhost-pull.timer lazarusmud-backup-offhost-pull.service lazarusmud-host-restart.timer lazarusmud-host-restart.service)
BIN=$HOME/.local/bin/lazarusmud-admin
DESKTOP=${XDG_DATA_HOME:-$HOME/.local/share}/applications/lazarusmud-admin.desktop
# The installer's helpers, pinned: the same refs as deploy/helper-images.json (scripts/pin-images.mjs rewrites both).
HELPER_IMAGES=(alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf)
ALPINE=${HELPER_IMAGES[0]}

go=0 everything=0 data= project=lazarusmud
PREREQS_RECORD=/var/lib/lazarusmud-prereqs/added   # written by install-prereqs.sh, with its own copy beside it
while (( $# )); do
  case $1 in
    --go) go=1 ;;
    --everything) everything=1 ;;
    --data) data=${2:?--data needs a folder}; shift ;;
    --project) project=${2:?--project needs a name}; shift ;;
    -h|--help) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done
[[ $(id -u) != 0 ]] || { echo "Run this as the user that installed the game, not with sudo or as root." >&2; exit 1; }
[[ -f $DEPLOY/install.mjs && -f $DEPLOY/compose.yaml ]] || { echo "$REPO does not look like the LazarusMUD game files." >&2; exit 1; }

# The data folder: --data, else the one the installed watchdog job names (its watchdog.env says LAZARUSMUD_DATA).
if [[ -z $data && -f $UNIT_DIR/lazarusmud-watchdog.service ]]; then
  envf=$(sed -n 's/.*--env-file=\([^ ]*\).*/\1/p' "$UNIT_DIR/lazarusmud-watchdog.service" | head -1)
  [[ -f $envf ]] && data=$(sed -n 's/^LAZARUSMUD_DATA=//p' "$envf" | head -1)
fi
data=${data:-$HOME/lazarusmud-data}
data=$(realpath -m "$data")

# Refuse a data folder that could be something else: home, /, the game files, or one with no installer subfolders.
if (( everything )); then
  case $data in "$HOME"|/|/home|"$REPO"|"$REPO"/*) echo "Refusing to delete $data as the data folder." >&2; exit 1 ;; esac
  if [[ -d $data && ! -d $data/db && ! -f $data/engine.env && ! -f $data/watchdog.env ]]; then
    echo "$data has no db folder, engine.env or watchdog.env, so it is not a LazarusMUD data folder. Pass --data." >&2; exit 1
  fi
fi

say() { printf '%s\n' "$*"; }
act() { if (( go )); then "$@"; else printf '  would run: %s\n' "$*"; fi; }
del() { for p in "$@"; do if [[ -e $p || -L $p ]]; then act rm -rf -- "$p"; fi; done; }
have_docker() { command -v docker >/dev/null && docker info >/dev/null 2>&1; }
# SYS-platform-beta/uninstall-removes-shared-caddy: only what this install made goes. A container is this install's when compose
# or the installer's image pins (deploy/install.mjs PIN_PROJECT_LABEL) labelled it with the project; running or not counts alike.
others() {  # others <docker ps filter>: a container of something else matches it (or Docker would not say: then nothing goes)
  local c all label
  all=$(docker ps -aq --filter "$1") || return 0
  for c in $all; do
    label=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}/{{index .Config.Labels "lazarusmud.pin.project"}}' "$c") || return 0
    [[ $label == "$project/"* || $label == */"$project" ]] || return 0
  done
  return 1
}
other_game() {  # another LazarusMUD on this computer, even one that is down: its pins, or game images this install leaves
  local p all
  all=$(docker ps -a --filter "label=lazarusmud.pin.project" --format '{{.Label "lazarusmud.pin.project"}}') || return 0
  for p in $all; do [[ $p == "$project" ]] || return 0; done
  (( engine_left ))
}
remove_image() {  # remove_image <image>: an outside image the installer had Docker fetch
  local id name=${1%@*}
  id=$(docker image inspect -f '{{.Id}}' "$1" 2>/dev/null) || return 0
  if others "ancestor=$id"; then say "  Kept the image $name: something else on this computer uses it."
  elif other_game; then say "  Kept the image $name: another game on this computer may need it."
  else act docker rmi "$1" || say "  Kept the image $name: Docker did not remove it."; fi
}
engine_left=0
# The images this install ran, read before step 4 removes the pins and step 5 the file: `lazarusmud-engine:v1.2.0 ...`
my_images=" $(docker ps -a --filter "label=lazarusmud.pin.project=$project" --format '{{.Label "lazarusmud.pin.image"}}' 2>/dev/null | tr '\n' ' ' || true)"
[[ ! -f $DEPLOY/.env ]] || my_images+="$(sed -nE 's/^(ENGINE|EDGE)_IMAGE=([^@]*).*/\2/p' "$DEPLOY/.env" | tr -d '\r' | tr '\n' ' ')"
rmdir_empty() { for d in "$@"; do if [[ -d $d ]] && [[ -z $(ls -A "$d") ]]; then act rmdir -- "$d"; fi; done; }

(( go )) || say "Plan only: nothing is changed. Add --go to do it."
say "Game files: $REPO"
say "Data folder: $data$( [[ -d $data ]] || echo ' (not there)')"
say "Docker project: $project"

if (( go && everything )); then
  say ""
  say "This deletes $data for good: every player, every backup and the backup key. It also deletes $REPO and this install's release files next to it."
  say "To confirm, type the data folder's last name ($(basename "$data")):"
  read -r answer || answer=
  [[ $answer == "$(basename "$data")" ]] || { say "That did not match. Nothing was changed."; exit 1; }
fi

say ""
say "1. Background jobs (systemd user services)"
if command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then
  for u in "${UNITS[@]}"; do
    if [[ -f $UNIT_DIR/$u ]] || systemctl --user is-active --quiet "$u" 2>/dev/null; then
      # A timer's own service has no [Install] section: disable would only print systemd's warning, so just stop it.
      if grep -q '^\[Install\]' "$UNIT_DIR/$u" 2>/dev/null; then act systemctl --user disable --now "$u"
      else act systemctl --user stop "$u"; fi
    fi
  done
else
  say "  systemd has no user session here (sign in over ssh as $USER, not with su or sudo); only the unit files are removed."
fi
for u in "${UNITS[@]}"; do del "$UNIT_DIR/$u"; done
if command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then
  act systemctl --user daemon-reload
  act systemctl --user reset-failed
fi

say "2. The lazarusmud-admin command and its launcher"
del "$BIN" "$DESKTOP"

say "3. Terminal profile line"
for prof in "$HOME/.bashrc" "$HOME/.zshrc"; do
  [[ -f $prof ]] || continue
  # The installer appends "\n# LazarusMUD folder names\nsource '<data>/lazarusmud-env.sh'\n"; drop those lines only.
  if grep -qE "^source .*lazarusmud-env\.sh'?$" "$prof"; then
    if (( go )); then
      # Drop each source line, the note line right above it, and the one blank line the installer put above the note.
      tmp=$(mktemp "$prof.XXXXXX")
      awk '{ l[NR] = $0 }
        END {
          for (i = 1; i <= NR; i++) if (l[i] ~ /^source .*lazarusmud-env\.sh.?$/) {
            skip[i] = 1
            if (i > 1 && l[i-1] == "# LazarusMUD folder names") { skip[i-1] = 1; if (i > 2 && l[i-2] == "") skip[i-2] = 1 }
          }
          for (i = 1; i <= NR; i++) if (!skip[i]) print l[i]
        }' "$prof" > "$tmp"
      cat "$tmp" > "$prof" && rm -f "$tmp"   # cat keeps the profile's own owner and mode
      say "  Removed the LazarusMUD lines from $prof"
    else say "  would remove the LazarusMUD lines from $prof"; fi
  fi
done

say "4. Docker: the game's containers, network and images"
if have_docker; then
  mine="label=com.docker.compose.project=$project"
  containers=$(docker ps -a --filter "$mine" --format '{{.Names}}')
  if [[ -n $containers ]]; then
    # names have no spaces; each list is one argument per name
    act docker stop -t 30 $containers
    act docker rm $containers
  else say "  No containers for project $project."; fi
  # Not `compose down`: it would take a network a stopped container of something else still needs to start.
  for n in $(docker network ls --filter "$mine" --format '{{.Name}}'); do
    if others "network=$n"; then say "  Kept the network $n: something else on this computer uses it."
    else act docker network rm "$n" || say "  Kept the network $n: Docker did not remove it."; fi
  done
  # deploy/compose.yaml's `sockets`: in memory, no game data
  for v in $(docker volume ls -q --filter "$mine"); do
    if others "volume=$v"; then say "  Kept the volume $v: something else on this computer uses it."
    else act docker volume rm "$v" || say "  Kept the volume $v: Docker did not remove it."; fi
  done
  # The game images. This install's are the ones it pinned (one never-started container each,
  # SYS-platform-beta/release-image-prune-shared-pin) and the tags the installer gives: a build id (a short commit id or "local"), or a
  # release's tag (v1.2.3); plus "-<project>" for a dev build under a project other than lazarusmud.
  pins="label=lazarusmud.pin.project=$project"
  for c in $(docker ps -aq --filter "$pins"); do act docker rm "$c"; done
  for t in $(docker images --format '{{.Tag}}' lazarusmud-engine); do
    i=lazarusmud-engine:$t
    if [[ $my_images == *" $i "* ]] || [[ $project == lazarusmud && $t =~ ^([0-9a-f]+|local|v[0-9][0-9A-Za-z.-]*)$ ]] || [[ $project != lazarusmud && $t == *-"$project" ]]; then
      if others "label=lazarusmud.pin.image=$i" || others "ancestor=$i"; then say "  Kept the image $i: another game on this computer uses it."; engine_left=1
      else act docker rmi "$i" || { say "  Kept the image $i: Docker did not remove it."; engine_left=1; }; fi
    elif [[ $t != "<none>" ]]; then say "  Kept the image $i: this install did not make it."; engine_left=1; fi
  done
  # The proxy and tunnel images.
  for i in $(sed -nE 's/^ *image: ((caddy|cloudflare\/cloudflared):[^ ]*).*/\1/p' "$DEPLOY/compose.yaml"); do remove_image "$i"; done
else
  say "  Docker is not running or not usable without sudo; skipped. Containers may still be there."
fi

say "5. deploy/.env (the tunnel token and the local-port lines)"
del "$DEPLOY/.env"

if (( everything )); then
  say "6. The data folder"
  if [[ -d $data ]]; then
    # An install from before s400 gave db/ and avatars/ to the image's user (uid 10001), so the host user cannot delete
    # them; a throwaway container can. A newer install runs the engine as the host user (installer-linux-data-owner).
    if find "$data" ! -user "$(id -u)" -print -quit 2>/dev/null | grep -q .; then
      if have_docker; then act docker run --rm -v "$data:/d" "$ALPINE" sh -c 'rm -rf /d/* /d/.[!.]* /d/..?*'
      else say "  Some files in $data belong to another user and Docker is not usable; delete them with sudo rm -rf $data"; fi
    fi
    del "$data"
  else say "  Not there."; fi

  say "7. Shared downloads"
  if have_docker; then
    for i in "${HELPER_IMAGES[@]}"; do remove_image "$i"; done
    say "  Docker's build cache is shared by every project; to clear it: docker builder prune"
  fi
  # SYS-platform-beta/uninstall-everything-shared-files: these belong to the user, not to this install. pnpm's folder also holds
  # the tools of `pnpm add -g`, and ~/.docker holds contexts, builders, plugins and sign-ins, so none of them is deleted.
  local_share=${XDG_DATA_HOME:-$HOME/.local/share} local_state=${XDG_STATE_HOME:-$HOME/.local/state} cache=${XDG_CACHE_HOME:-$HOME/.cache}
  [[ ! -d $local_share/pnpm ]] || say "  Kept pnpm's downloads: other projects may use them. To clear what no project uses: pnpm store prune"
  [[ ! -d $cache/node-gyp ]] || say "  Kept node-gyp's downloads: other projects may use them. To clear them: $(printf 'rm -rf -- %q' "$cache/node-gyp")"
  [[ ! -d $HOME/.docker ]] || say "  Kept ~/.docker: it can hold your own Docker settings. To clear it, if nothing in it is yours: $(printf 'rm -rf -- %q' "$HOME/.docker")"

  say "8. These game files"
  cd /
  del "$REPO"

  # SYS-platform-beta/uninstall-release-files: the guide puts each release's image and web page files next to the game
  # folder (#install-files). Only a release this install ran goes, and only when no other game can need its files: none has its
  # image pinned, and no other game folder is next to them.
  say "9. The release files next to them"
  beside=$(dirname "$REPO")
  shopt -s nullglob
  release_files=("$beside"/lazarusmud-engine-v*-*.tar "$beside"/lazarusmud-client-v*.tar.gz)
  neighbour=0
  for d in "$beside"/*/deploy/install.mjs; do [[ $d == "$DEPLOY/install.mjs" ]] || neighbour=1; done
  shopt -u nullglob
  kept_files=()
  for f in ${release_files[@]+"${release_files[@]}"}; do
    v=$(basename "$f"); v=${v#lazarusmud-engine-}; v=${v#lazarusmud-client-}; v=${v%.tar.gz}; v=${v%-amd64.tar}; v=${v%-arm64.tar}
    if (( ! neighbour )) && [[ $my_images == *" lazarusmud-engine:$v "* ]] && ! others "label=lazarusmud.pin.image=lazarusmud-engine:$v"; then del "$f"
    else kept_files+=("$f"); fi
  done
  (( ${#release_files[@]} )) || say "  None there."
  if (( ${#kept_files[@]} )); then
    say "  Kept ${#kept_files[@]} release file(s): another game may need them, or this install did not run that release. To delete them: rm --$(printf ' %q' "${kept_files[@]}")"
  fi
fi

# Empty folders the install made (printed only when there are some; after --go they are already gone from the plan).
empties=("$UNIT_DIR" "$(dirname "$UNIT_DIR")" "$(dirname "$BIN")" "$(dirname "$DESKTOP")")
(( everything )) && empties+=("$local_share" "$local_state" "$HOME/.local" "${XDG_CONFIG_HOME:-$HOME/.config}" "$HOME/.npm")
rmdir_empty "${empties[@]}"

say ""
# install-prereqs.sh keeps a root-owned copy of itself beside its record (the game files may be gone by now).
prereqs_copy=$(dirname "$PREREQS_RECORD")/install-prereqs.sh
if [[ -f $PREREQS_RECORD ]]; then
  say "Docker, Node.js and pnpm are still installed. This script never removes them."
  say ""
  say "  !! WARNING: they belong to the whole computer, not just the game. If anything else here uses Docker,"
  say "  !! Node.js or pnpm, do NOT run the command below: it deletes every Docker container, image and volume on"
  say "  !! this computer, whoever made them. Remove only what you do not need, by hand:"
  say "  !!   deploy/guide/index.html#remove-tools"
  say ""
  say "  If nothing else uses them, this removes what install-prereqs.sh installed. It lists everything first and"
  say "  asks you to type remove:"
  if [[ -f $prereqs_copy ]]; then say "    sudo bash $prereqs_copy --remove"
  elif (( ! everything )); then say "    sudo $REPO/deploy/linux/install-prereqs.sh --remove"
  else say "    sudo deploy/linux/install-prereqs.sh --remove   (from a fresh copy of the game files)"; fi
  say ""
fi
if [[ -d /etc/sudoers.d && ! -x /etc/sudoers.d ]]; then
  say "If you installed the restart for system updates (install-host-restart.sh), it may still restart this computer. To take that back:"
  say "    sudo rm -f /etc/sudoers.d/lazarusmud-host-restart"
elif [[ -e /etc/sudoers.d/lazarusmud-host-restart ]]; then
  say "The restart for system updates may restart this computer (install-host-restart.sh). To take that back:"
  say "    sudo rm /etc/sudoers.d/lazarusmud-host-restart"
fi
say "Linger keeps your jobs running after you sign out. The installer may have turned it on."
if [[ $(loginctl show-user "$USER" -p Linger --value 2>/dev/null || echo no) == yes ]]; then
  say "  It is on. To turn it off (if nothing else of yours needs it): sudo loginctl disable-linger $USER"
fi
if (( go )); then say "Done."; else say "Nothing was changed. Run again with --go to do it."; fi
