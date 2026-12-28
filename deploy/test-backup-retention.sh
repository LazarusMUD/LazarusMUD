#!/usr/bin/env bash
# Test of backup-offhost.sh retention (7 days + 4 Sundays): builds fake hourly backups over 40 days in a temp folder,
# asks `--prune-dry-run` what it would delete and checks what is kept. bash 3.2 compatible.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fail=0
check() { if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: got '$2' want '$3'"; fail=1; fi; }
# 2026-11-22 is a Sunday. 40 days x 3 files (01:05, 13:05, 23:05 UTC), the last day only up to 13:05.
for back in $(seq 0 39); do
  day=$(date -u -j -v-"${back}"d -f %Y%m%d 20261122 +%Y%m%d 2>/dev/null || date -u -d "20261122 -${back} day" +%Y%m%d)
  for t in 010500 130500 230500; do
    if (( back == 0 )) && [[ $t == 230500 ]]; then continue; fi
    : > "$T/players-${day}T${t}Z.db.age"
  done
done
: > "$T/notes.txt"; : > "$T/players-20261122T130500Z.db.age.part"   # unrelated files are never touched
"$HERE/backup-offhost.sh" --prune-dry-run "$T" | sort > "$T/.del"
all=$(ls "$T" | grep -E '^players-[0-9]{8}T[0-9]{6}Z\.db\.age$' | sort)
keep=$(comm -23 <(echo "$all") "$T/.del" | sed -e 's/players-//' -e 's/T.*//' | tr '\n' ' ')
# newest per day for 11-22..11-16 (7 days), Sundays 11-22 (same file), 11-15, 11-08, 11-01
check "kept days" "$keep" "20261101 20261108 20261115 20261116 20261117 20261118 20261119 20261120 20261121 20261122 "
check "kept 11-22 is the newest of the day" "$(comm -23 <(echo "$all") "$T/.del" | grep 20261122)" "players-20261122T130500Z.db.age"
check "kept 11-21 is 23:05" "$(comm -23 <(echo "$all") "$T/.del" | grep 20261121)" "players-20261121T230500Z.db.age"
check "unrelated files untouched" "$(grep -c -e notes -e part "$T/.del" || true)" "0"
# a real prune leaves exactly those, and a second run deletes nothing
cp -R "$T" "$T.real"; rm -f "$T.real/.del"
"$HERE/backup-offhost.sh" --prune-dry-run "$T.real" | while IFS= read -r f; do rm -f "$T.real/$f"; done
check "files left" "$(ls "$T.real" | grep -c '^players-.*Z\.db\.age$')" "10"
check "second run idempotent" "$("$HERE/backup-offhost.sh" --prune-dry-run "$T.real" | wc -l | tr -d ' ')" "0"
rm -rf "$T.real"
# outage: three old files only, all kept
mkdir "$T/old"; for d in 20260101 20260102 20260103; do : > "$T/old/players-${d}T010000Z.db.age"; done
check "short history kept whole" "$("$HERE/backup-offhost.sh" --prune-dry-run "$T/old" | wc -l | tr -d ' ')" "0"
(( fail == 0 )) && echo "PASS" || { echo "FAILED"; exit 1; }
