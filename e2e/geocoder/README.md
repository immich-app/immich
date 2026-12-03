# Geocoder dataset smoke test

Build the server image for this checkout with `mise //e2e:build`. Generate the two-day fixture using the build and check commands in `geocoder/testdata/immich-e2e/README.md` in the geoshenanigans repository at `ae2a0ddb`. Set `IMMICH_GEOCODER_FIXTURE` to the absolute output directory containing `seed/cities/.generation.json` and `mirror/builds/latest.json`.

Run `mise //e2e:test-geocoder`. The task starts a private PostgreSQL, Redis and Immich stack. It reads the admin status and checks a reverse lookup at (39, −108) in the generation reported by the API worker. After starting the fixture mirror it requests a manual update and checks that the API worker has switched from Fixture Crossing to Fixture Junction. The mirror request log must show a patch download. The task removes its containers and volumes on exit.

## Run on a shared filesystem

To repeat the smoke on NFS or SMB, mount a disposable export on the Docker host. In a Compose override, bind an empty directory on that mount to `/data/geocoder` in the `server` service. Set `IMMICH_GEOCODER_E2E_OVERRIDE` to the absolute path of that override and run the same task. Use a fresh directory for each run so the seed assertion exercises first boot. Inspect `networkFilesystem` and the mount warning in the printed admin status. Bind-mounted files remain on the export after the task exits.
