import hashlib
import os
import subprocess
import sys
import tarfile
import tomllib
from pathlib import Path


def fixture_pin(pin_file, cargo_file):
    pin = tomllib.loads(pin_file.read_text())
    dependencies = tomllib.loads(cargo_file.read_text())["workspace"]["dependencies"]
    if pin["revision"] != dependencies["geocoder-node"]["rev"]:
        raise ValueError("G6 fixture revision must match the native geocoder revision")
    return pin


def unpack(archive, destination, expected):
    with archive.open("rb") as data:
        if hashlib.file_digest(data, "sha256").hexdigest() != expected:
            raise ValueError("G6 fixture SHA-256 mismatch")
    with tarfile.open(archive, "r:gz") as bundle:
        bundle.extractall(destination, filter="data")


def fetch(base_url, destination, pin):
    if not base_url:
        print("::notice::Skipping the geocoder lifecycle smoke. IMMICH_GEOCODER_FIXTURE_URL is unset.")
        return
    url = f"{base_url.rstrip('/')}/immich-e2e-v{pin['revision']}/immich-geocoder-fixture.tar.gz"
    destination.mkdir(parents=True, exist_ok=True)
    archive = destination / "fixture.tar.gz"
    subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
         "--proto-redir", "=https", "--output", archive, url], check=True
    )
    unpack(archive, destination, pin["sha256"])


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    pin = fixture_pin(here / "fixture.toml", here.parents[1] / "native/Cargo.toml")
    fetch(os.environ.get("IMMICH_GEOCODER_FIXTURE_URL"), Path(sys.argv[1]), pin)
