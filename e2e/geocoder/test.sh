#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
test -s "${IMMICH_GEOCODER_FIXTURE:?Set the absolute G6 fixture bundle path}/seed/cities/.generation.json"
compose=(docker compose --project-name "immich-geocoder-test-$$" -f compose.yml)
if [[ -n "${IMMICH_GEOCODER_E2E_OVERRIDE:-}" ]]; then
  compose+=(-f "$IMMICH_GEOCODER_E2E_OVERRIDE")
fi

cleanup() {
  if [[ $? != 0 ]]; then
    "${compose[@]}" logs --no-color --tail 100
  fi
  "${compose[@]}" down -v --remove-orphans
}
trap cleanup EXIT
"${compose[@]}" up -d server
for marker in 'Immich Server is listening' 'Immich Microservices is running'; do
  for ((i = 0; i < 120; i++)); do
    if "${compose[@]}" logs --no-color server | grep -F "$marker" >/dev/null; then
      break
    fi
    sleep 1
  done
  "${compose[@]}" logs --no-color server | grep -F "$marker" >/dev/null
done
"${compose[@]}" exec -T server node /test/geocoder/lookup.mjs seed
"${compose[@]}" up -d --wait mirror
"${compose[@]}" exec -T server node /test/geocoder/lookup.mjs update
requests=$("${compose[@]}" logs --no-color mirror)
grep -E 'GET /builds/.+/patch\.gcpatch' <<< "$requests"
if grep -E 'GET /builds/.+\.zst' <<< "$requests"; then
  echo 'Unexpected full download during the patch update' >&2
  exit 1
fi
"${compose[@]}" exec -T server node /test/geocoder/lookup.mjs streets
"${compose[@]}" exec -T server node /test/geocoder/lookup.mjs max
