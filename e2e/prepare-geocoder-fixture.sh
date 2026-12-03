#!/usr/bin/env bash
set -euo pipefail

here=$(cd -- "$(dirname -- "$0")" && pwd)
destination=${IMMICH_E2E_GEOCODER_FIXTURE_DIR:-"$here/geocoder-fixture"}
scratch=$(mktemp -d "${TMPDIR:-$here}/geocoder-fixture.XXXXXXXX")
trap 'chmod -R u+w "$scratch"; rm -rf "$scratch"' EXIT

archive=immich-geocoder-fixture.tar.gz
curl --fail --silent --show-error --location "$1" --output "$scratch/$archive"
(cd "$scratch" && sha256sum -c "$here/geocoder-fixture.sha256")
mkdir -p "$scratch/fixture" "$(dirname -- "$destination")"
tar -xzf "$scratch/$archive" -C "$scratch/fixture"
if [[ -d "$destination" ]]; then
  diff -qr "$scratch/fixture" "$destination"
else
  mv "$scratch/fixture" "$destination"
fi
