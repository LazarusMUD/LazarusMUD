#!/usr/bin/env bash
# SYS-platform-beta/prod-build: build the production engine and client, boot dist/ the way the service does
# (NODE_ENV=production, data and DB paths from env), wait for engine_started, fetch the page's map file, then SIGTERM
# and expect a clean exit 0.
#   scripts/prod-smoke.sh            # uses packages/engine/data as GAME_DATA_DIR
#   GAME_DATA_DIR=/srv/data scripts/prod-smoke.sh
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
want="$(cat "$REPO/.nvmrc")"
have="$(node -v | sed 's/^v//')"
# SYS-platform-beta/node-pin-updates: the same major as .nvmrc, and not older than it (apt brings the major's security releases).
[[ "${have%%.*}" == "${want%%.*}" ]] || { echo "node $have, .nvmrc wants major ${want%%.*}" >&2; exit 1; }
[[ "$(printf '%s\n%s\n' "$want" "$have" | sort -V | head -1)" == "$want" ]] || { echo "node $have is older than .nvmrc $want" >&2; exit 1; }

# SYS-platform-beta/prod-smoke-runtime-tree: the engine with its workspace packages, run from their dist/ (--conditions below),
# as deploy/Dockerfile.engine does. A fresh tree has no dist/ yet.
pnpm --dir "$REPO" --filter "@lazarus/engine..." build
VITE_WS_URL="wss://mud.example.invalid/ws" pnpm --dir "$REPO" --filter @lazarus/web-client build >/dev/null
[[ -f "$REPO/packages/web-client/dist/index.html" ]] || { echo "client build missing index.html" >&2; exit 1; }
# SYS-platform-beta/client-runtime-data: the page holds no game data; the engine serves it.
[[ ! -e "$REPO/packages/web-client/dist/data" ]] || { echo "client build has a data/ folder (game content)" >&2; exit 1; }
data_dir="${GAME_DATA_DIR:-$REPO/packages/engine/data}"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
log="$tmp/engine.log"
# SYS-platform-beta/prod-smoke-windows-sigterm: Windows has no SIGTERM (Git Bash's kill just ends the program). There, a small
# module loaded with the engine watches for a file and raises the same SIGTERM event inside it, so its own shutdown runs.
node_args=(--conditions=lazarus-dist)
stop_file=""
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*)
  stop_file="$tmp/stop"
  cat >"$tmp/stop-on-file.mjs" <<'JS'
import { existsSync } from "node:fs";
import { isMainThread } from "node:worker_threads";
if (isMainThread) {
  const t = setInterval(() => {
    if (!existsSync(process.env.SMOKE_STOP_FILE)) return;
    clearInterval(t);
    process.emit("SIGTERM");
  }, 200);
  t.unref();
}
JS
  SMOKE_STOP_FILE="$(cygpath -m "$stop_file")"
  export SMOKE_STOP_FILE
  node_args+=(--import "file:///$(cygpath -m "$tmp/stop-on-file.mjs")")
  ;;
esac
(
  cd "$REPO/packages/engine"
  NODE_ENV=production HOST=127.0.0.1 PORT="${SMOKE_PORT:-3420}" CLIENT_ORIGIN=https://mud.example.invalid \
    DB_PATH="$tmp/players.db" GAME_DATA_DIR="$data_dir" BUILD_ID=smoke \
    exec node "${node_args[@]}" dist/index.js >"$log" 2>&1
) &
pid=$!
for _ in $(seq 1 60); do
  grep -q '"event":"engine_started"' "$log" && break
  kill -0 "$pid" 2>/dev/null || { cat "$log" >&2; echo "engine exited before engine_started" >&2; exit 1; }
  sleep 1
done
grep -q '"event":"engine_started"' "$log" || { cat "$log" >&2; echo "no engine_started in 60 s" >&2; exit 1; }
# The web page's map file from the game-data worker: 200 with the data's rooms.json, else 404 (an empty map).
want_map=404; [[ -f "$data_dir/rooms.json" ]] && want_map=200
got_map="$(curl -s -o "$tmp/layout.json" -w '%{http_code}' --max-time 120 "http://127.0.0.1:${SMOKE_PORT:-3420}/data/rooms-layout.json" || true)"
[[ "$got_map" == "$want_map" ]] || { cat "$log" >&2; echo "GET /data/rooms-layout.json: $got_map, want $want_map" >&2; exit 1; }
# SYS-platform-beta/map-data-ready-gate + map-data-cache: the game opened once the data was built, and saved the build.
for _ in $(seq 1 200); do grep -q '"event":"game_opened"' "$log" && break; sleep 1; done
grep -q '"event":"game_opened"' "$log" || { cat "$log" >&2; echo "no game_opened (the map-data gate never opened cleanly)" >&2; exit 1; }
# Keyed file names since update-prebuild-map-data: map-data.<key16>.cache.
if [[ -f "$data_dir/rooms.json" ]] && ! compgen -G "$tmp/map-data.*.cache" > /dev/null; then cat "$log" >&2; echo "no map-data.<key>.cache beside the DB" >&2; exit 1; fi
if [[ -n "$stop_file" ]]; then : >"$stop_file"; else kill -TERM "$pid"; fi
code=0
wait "$pid" || code=$?
[[ $code -eq 0 ]] || { cat "$log" >&2; echo "engine exited $code after SIGTERM" >&2; exit 1; }
grep -q '"event":"shutdown"' "$log" || { cat "$log" >&2; echo "no shutdown line after SIGTERM" >&2; exit 1; }
echo "prod-smoke ok: node $have, dist booted on GAME_DATA_DIR, map data $got_map, SIGTERM saved and exited"
