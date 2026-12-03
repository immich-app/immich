import hashlib
import io
import tarfile
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from fixture import fetch, fixture_pin, unpack


class FixtureTest(unittest.TestCase):
    def test_native_revision_must_match_even_before_publication(self):
        here = Path(__file__).resolve().parent
        pin = here / "fixture.toml"
        fixture_pin(pin, here.parents[1] / "native/Cargo.toml")
        with tempfile.TemporaryDirectory() as root:
            cargo = Path(root) / "Cargo.toml"
            cargo.write_text('[workspace.dependencies.geocoder-node]\nrev = "old"')
            with self.assertRaisesRegex(ValueError, "revision"):
                fixture_pin(pin, cargo)

    def test_unpublished_url_skips_without_downloading(self):
        with redirect_stdout(io.StringIO()) as output, patch("fixture.subprocess.run") as download:
            fetch("", None, {})
        download.assert_not_called()
        self.assertIn("IMMICH_GEOCODER_FIXTURE_URL is unset", output.getvalue())

    def test_download_uses_the_revision_and_checks_bytes_before_extraction(self):
        with tempfile.TemporaryDirectory() as root:
            destination = Path(root)
            archive = destination / "fixture.tar.gz"
            with tarfile.open(archive, "w:gz") as bundle:
                bundle.addfile(tarfile.TarInfo("seed-stamp"))
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                unpack(archive, destination, "corrupt")
            self.assertFalse((destination / "seed-stamp").exists())
            pin = {"revision": "abc", "sha256": hashlib.sha256(archive.read_bytes()).hexdigest()}
            with patch("fixture.subprocess.run") as download:
                fetch("https://mirror.example/releases/download/", destination, pin)
            self.assertEqual(download.call_args.args[0][-1],
                             "https://mirror.example/releases/download/immich-e2e-vabc/immich-geocoder-fixture.tar.gz")
            self.assertTrue((destination / "seed-stamp").is_file())


if __name__ == "__main__":
    unittest.main()
