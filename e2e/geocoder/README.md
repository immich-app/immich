# Geocoder dataset smoke test

The **Geocoder lifecycle smoke** workflow can be started manually. Until the owner publishes the G6 archive, it reports a skip. After publication, set the repository variable `IMMICH_GEOCODER_FIXTURE_URL` to the HTTPS release download base URL. The downloader appends `immich-e2e-v<full revision>/immich-geocoder-fixture.tar.gz`, checks that the revision matches `native/Cargo.toml`, and verifies the archive SHA-256 against `fixture.toml` before extracting it.

For a local run, set `IMMICH_GEOCODER_FIXTURE` to an absolute directory. Download the pinned fixture with `python3 e2e/geocoder/fixture.py "$IMMICH_GEOCODER_FIXTURE"` and the same base URL. Before publication, generate it using the build and check commands in geoshenanigans at the revision in `fixture.toml` (`geocoder/testdata/immich-e2e/README.md`). The resulting directory contains `seed/cities/.generation.json` and `mirror/builds/latest.json`. Build the server image with `mise //e2e:build immich-server`.

Initialize the GPS photo fixtures with `git submodule update --init e2e/test-assets` and run `mise //e2e:test-geocoder`. The task starts a private PostgreSQL, Redis and Immich stack. It reads the admin status and checks a reverse lookup at (39, −108) through the authenticated map API. After starting the fixture mirror it requests a manual update and checks that the API worker has switched from Fixture Crossing to Fixture Junction. The smoke uploads GPS photos before and after the swap, checks stored EXIF and runs the admin Missing and All actions. The mirror request log must show a patch download. The task removes its containers and volumes on exit.

## Run on a shared filesystem

To repeat the smoke on NFS or SMB, mount a disposable export on the Docker host. In a Compose override, bind an empty directory on that mount to `/data/geocoder` in the `server` service. Set `IMMICH_GEOCODER_E2E_OVERRIDE` to the absolute path of that override and run the same task. Use a fresh directory for each run so the seed assertion exercises first boot. Inspect `networkFilesystem` and the mount warning in the printed admin status. Bind-mounted files remain on the export after the task exits.
