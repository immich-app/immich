# Testing

## Server

### Unit tests

Unit tests are run with `mise //server:test`.
You need to run `mise //server:install` before _once_.

### End to end tests

Prepare the pinned geocoder fixture before starting the e2e stack. The setup script accepts the fixture release URL or a local archive via `file://`.

```bash
bash e2e/prepare-geocoder-fixture.sh file:///path/to/immich-geocoder-fixture.tar.gz
```

Both Compose variants use the fixture's `test` region, mount its Cities seed read-only, and serve `mirror/` on the Compose network. Set `IMMICH_E2E_GEOCODER_FIXTURE_DIR` to use a different extraction directory. In CI, `IMMICH_E2E_GEOCODER_FIXTURE_URL` supplies the archive URL.

The e2e tests can be run by first starting up a test production environment via:

```bash
mise e2e
```

Before you can run the tests, you need to run the following commands _once_:

- `mise //e2e:ci-setup` (installs e2e, SDK, and CLI dependencies)
- `mise //:open-api`

Once the test environment is running, the e2e tests can be run via:

```bash
mise //e2e:test
```

The tests check various things including:

- Authentication and authorization
- Query param, body, and URL validation
- Response codes
- Thumbnail generation
- Metadata extraction
- Library scanning
