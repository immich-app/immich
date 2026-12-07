# Reverse geocoding

Immich looks up the places of your photos from their GPS coordinates ([reverse geocoding](https://en.wikipedia.org/wiki/Reverse_geocoding)) and finds places by name for the map and the location picker. Both run on your own server with a place dataset built from [OpenStreetMap](https://www.openstreetmap.org/copyright) data, so photo coordinates never leave the server.

The **Cities** dataset is part of the server image. Lookups and place search work from the first start, also without internet access. Larger datasets add landmarks, streets and addresses, and download from a dataset mirror.

**Reverse Geocoding** under **Administration → Settings → Map & GPS Settings** turns the feature on or off. Turning it off stops lookups, place search, re-geocode requests and dataset updates.

## Usage

During metadata extraction, Immich looks up the place of every photo with GPS coordinates. It stores the city, state and country and, with the larger datasets, the landmark and the full address. Places appear in the photo details, on the map, in Places, Explore and Landmarks, in slideshows and memories, and in [smart search](/features/searching.md). Phones receive them with the rest of the photo metadata.

<img src={require('./img/reverse-geocoding-mobile3.webp').default} width='33%' title='Reverse Geocoding' />
<img src={require('./img/reverse-geocoding-mobile1.webp').default} width='33%' title='Reverse Geocoding' />
<img src={require('./img/reverse-geocoding-mobile2.webp').default} width='33%' title='Reverse Geocoding' />

## Datasets

Choose the dataset under **Administration → Settings → Map & GPS Settings → Reverse Geocoding**. Each card lists the download, the size on disk and the free space an install needs, taken from the latest build on the dataset mirror.

| Dataset              | Adds                                                                       | Download                           | On disk   |
| :------------------- | :------------------------------------------------------------------------- | :--------------------------------- | :-------- |
| Cities               | Countries, states and cities                                               | Included, 94 MiB when it refreshes | 201 MiB   |
| Places and landmarks | Suburbs, postcodes and major landmarks such as airports, parks and palaces | 314 MiB                            | 771 MiB   |
| Streets              | Street names and postcodes, without house numbers                          | 2.26 GiB                           | 3.66 GiB  |
| Street addresses     | House numbers and every named point of interest                            | 6.89 GiB                           | 11.21 GiB |
| Maximum quality      | Street addresses with exact boundaries                                     | 7.47 GiB                           | 11.80 GiB |

These sizes were measured on a planet build from October 2026. They grow as OpenStreetMap grows.

**Customize** overrides single parts of the selected dataset. Each option left on **Preset default** follows the dataset.

| Option             | Config property                               | Values                                                                                                             |
| :----------------- | :-------------------------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| Region             | `reverseGeocoding.geocoder.customize.region`  | `planet`, `europe`, `asia`, `north-america`, `south-america`, `africa`, `oceania`, `central-america`, `antarctica` |
| Coverage detail    | `reverseGeocoding.geocoder.customize.mode`    | `admin-minimal`, `admin`, `no-addresses`, `full`                                                                   |
| Boundary precision | `reverseGeocoding.geocoder.customize.quality` | `simplified`, `exact`                                                                                              |
| Points of interest | `reverseGeocoding.geocoder.customize.poiTier` | `none`, `major`, `notable`, `all`                                                                                  |
| Bodies of water    | `reverseGeocoding.geocoder.customize.water`   | `none`, `major`, `all`, `all-exact`                                                                                |
| Search names       | `reverseGeocoding.geocoder.customize.names`   | `en` (English and default names), `all`                                                                            |

The dataset mirror decides which combinations it publishes. Photos outside a regional selection get no location.

### Choose a dataset for your server

These measurements come from three emulated servers: a Raspberry Pi 4 class board with 4 slow cores, 1 GiB of memory and an SD card, a NAS with 2 cores, 2 GiB of memory and a hard disk, and a server with 4 cores, 4 GiB of memory and an SSD.

- **Cities** runs well on any server.
- **Places and landmarks** and **Streets** need memory for the page cache to keep place search fast. With 256 MiB free, a typical place search took 0.1 to 0.7 seconds on the board and the NAS. With 1 GiB free, it took a few milliseconds.
- **Street addresses** and **Maximum quality** need an SSD and at least 2 GiB of free memory. Each daily update rebuilds a large search index, and **Street addresses** writes about 25 GB each day. On an SD card or a hard disk, choose **Streets** or a smaller dataset.

| Dataset              | Daily download | Daily update, SSD server | NAS with a hard disk | Board with an SD card | Written per update |
| :------------------- | :------------- | :----------------------- | :------------------- | :-------------------- | :----------------- |
| Cities               | 100 KB         | 15 s                     | 29 s                 | 63 s                  | 0.3 GB             |
| Places and landmarks | 490 KB         | 47 s                     | 1.7 min              | 3.6 min               | 1.3 GB             |
| Streets              | 1.7 MB         | 1.9 min                  | 4 to 15 min          | 12 min                | 4.5 GB             |
| Street addresses     | 3.9 MB         | 10 min                   | 33 min to 2.3 h      | 71 min                | 25 GB              |
| Maximum quality      | 4.3 MB         | 11 min                   | Not measured         | About 77 min          | Not measured       |

The NAS range covers a slow and a fast hard disk.

## Disk space

The place data uses two filesystems.

- **Container storage**, usually Docker's data directory. The server image carries the Cities dataset at `/build/geocoder/cities`, about 201 MiB. It is read-only and always available, so the server falls back to it when the downloaded dataset is missing or damaged.
- **The dataset folder**, `UPLOAD_LOCATION/geocoder` by default (`/data/geocoder` in the container). It holds the downloaded dataset that answers lookups, the next version while an update builds it, and scratch files. Set [`IMMICH_GEOCODER_LOCATION`](/install/environment-variables.md#reverse-geocoding) to move it.

Space in the dataset folder. The peaks were measured. The last column is the folder size the free space check of a daily update asks for, the serving copy included.

| Dataset              | Serving copy | Peak, first install | Peak, daily update | Needed for daily updates |
| :------------------- | :----------- | :------------------ | :----------------- | :----------------------- |
| Cities               | 201 MiB      | 302 MiB             | 508 MiB            | 618 MiB                  |
| Places and landmarks | 771 MiB      | 1.07 GiB            | 1.82 GiB           | 1.91 GiB                 |
| Streets              | 3.66 GiB     | 3.98 GiB            | 7.64 GiB           | 7.73 GiB                 |
| Street addresses     | 11.21 GiB    | 11.21 GiB           | 25.04 GiB          | 25.57 GiB                |
| Maximum quality      | 11.80 GiB    | 11.80 GiB           | 26.21 GiB          | 26.74 GiB                |

Each install and update checks the free space before it writes anything and reports the shortfall in the status. The check asks for a little more than an update uses, so plan the dataset folder for the **Needed for daily updates** column. The settings card shows only the free space the first install needs. When you switch away from a downloaded dataset, the old one keeps answering until the new one is ready, so the first install needs that free space beside the old serving copy. The Cities dataset in the image is on container storage. Only its place search index, about 70 MB, goes in the dataset folder: the server builds it there when it first starts, and deletes it an hour after a downloaded dataset takes over. Old copies are deleted an hour after the switch, once no worker uses them.

On a filesystem without hard links, an update copies the files it would link, which needs up to another serving copy of free space.

## Updates

With **Dataset updates** set to **Download from the dataset mirror**, the default, the nightly task **Update the place dataset** (`nightlyTasks.geocoderUpdate`) checks the mirror once a day. The server also checks when it starts and when you change the dataset settings, and **Update now** in the dataset status checks at once.

- The mirror publishes a new build every day and keeps the daily patches for up to 14 days. A dataset within that window usually downloads only the patches, about 100 KB a day for Cities. An older dataset downloads in full.
- The Cities dataset in the image is usually two to four weeks old by the time you install a release. The first check therefore usually downloads Cities in full, about 94 MiB, once.
- The Cities dataset in the image ships without its place search index. On first start, and with updates off too, the server builds it first, in the background (under a minute on most servers). Place search finds no places until then, and reverse geocoding answers throughout.
- An update verifies every file against the published checksums, builds the place search index on your server, tests the new copy and then switches all workers to it. The dataset in use keeps answering until the switch.
- When the mirror cannot be reached or an update fails, Immich keeps the dataset it has and tries again at the next check. The status shows the error.
- The nightly check also rereads the dataset in use and compares it with its checksums: every night for datasets under 1 GiB, once a week for larger ones. A damaged copy is downloaded again, and the Cities dataset in the image answers in the meantime.
- A daily update does not change the places stored for your photos. Run **All** in the Geocoding job queue to look them up again.

### Dataset mirror

The default mirror is run by FUTO at `https://geoshenanigans-reverse-geocoding.t3.tigrisfiles.io/geocoder`. Every request carries only a file path, without photo coordinates or an install identifier. The mirror sees your server's IP address.

To use another mirror, set **Dataset mirror URL** under **Advanced**, or `reverseGeocoding.geocoder.mirrorUrl`. Use HTTPS for a remote mirror. HTTP is accepted, for a trusted network. The server does not follow redirects, and it rejects URLs with credentials, a query string or a fragment. When you turn updates on or change the URL, the server reads the mirror first and does not save the change if it cannot read it within 30 seconds.

Set **Dataset updates** to **Off** to stop all requests to the mirror. The server keeps serving the dataset it has. Installing a dataset that is not on disk yet needs updates on.

### Offline and air-gapped servers

The Cities dataset in the image works without internet access. With updates on and no internet access, the server keeps serving, shows the failed check in the status and tries again the next night. Set **Dataset updates** to **Off** to stop these checks.

To update the dataset or install a larger one without internet access, copy the files of your dataset from the dataset mirror into a local mirror folder on a computer with internet access, and bring the folder to the server. A build on the dataset mirror holds every dataset and region, so copy only the files your dataset needs. This script asks the server image which files those are, with the same code the server uses, and copies them together with `builds/latest.json`, the build's `configurations.json` and `checksums.sha256`, and the daily patches.

```js title="geocoder-mirror.mjs"
import { geocoder } from '@immich/native-core';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const [folder, preset, customize = '{}'] = process.argv.slice(2);
const upstream = process.env.UPSTREAM_URL ?? 'https://geoshenanigans-reverse-geocoding.t3.tigrisfiles.io/geocoder';

async function read(key) {
  const response = await fetch(`${upstream}/${key}`);
  if (!response.ok) {
    throw new Error(`${key}: HTTP ${response.status}`);
  }
  return response.text();
}

async function copy(key, { optional = false } = {}) {
  const path = join(folder, key);
  if (existsSync(path)) {
    return;
  }
  const response = await fetch(`${upstream}/${key}`);
  if (optional && response.status === 404) {
    return;
  }
  if (!response.ok) {
    throw new Error(`${key}: HTTP ${response.status}`);
  }
  await mkdir(dirname(path), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(`${path}.part`));
  await rename(`${path}.part`, path);
  console.log(key);
}

const latest = await read('builds/latest.json');
const build = `builds/${JSON.parse(latest).latest}`;
const configurations = await read(`${build}/configurations.json`);
const manifest = JSON.parse(configurations);
const selection = geocoder.resolveSelection(manifest, preset, JSON.parse(customize), 'immich');
await copy(`${build}/checksums.sha256`);
for (const { path } of geocoder.resolveFiles(manifest, selection, true).objects) {
  await copy(`${build}/${path}`);
}
const { files } = geocoder.resolveFiles(manifest, selection, false);
for (const dir of new Set(Object.values(files).map(({ source }) => dirname(source)))) {
  await copy(`${build}/${dir}/patch.gcpatch`, { optional: true });
}
await writeFile(join(folder, build, 'configurations.json'), configurations);
await writeFile(join(folder, 'builds/latest.json'), latest);
```

Run it with the server image of your Immich version, here `release`, and the dataset to copy, here **Streets**:

```bash
mkdir -p /srv/immich-mirror
docker run --rm --user "$(id -u):$(id -g)" \
  -v "$PWD/geocoder-mirror.mjs:/usr/src/app/server/geocoder-mirror.mjs:ro" \
  -v /srv/immich-mirror:/mirror \
  --entrypoint node ghcr.io/immich-app/immich-server:release \
  /usr/src/app/server/geocoder-mirror.mjs /mirror streets
```

- The datasets are `cities`, `standard` (Places and landmarks), `streets`, `addresses` (Street addresses) and `max` (Maximum quality).
- If you changed options under **Customize**, add them as JSON after the dataset, with the option names `region`, `mode`, `quality`, `poi_tier`, `water` and `names`, for example `'{"region":"europe"}'`.
- To copy from another mirror, pass its URL as `UPSTREAM_URL` with `-e`. To copy through a proxy, pass the [proxy variables](#proxies-and-private-certificate-authorities) the same way.

Each run copies the newest build and skips the files the folder already has. It copies the whole dataset, which the server needs to install the build in full, and the patches from the build before. Run it every day so the server can apply the daily patches instead of installing the dataset again. If the folder misses a build, or the dataset on the server is more than two weeks old, the server installs the newest build in full.

The server reads dataset files only from the newest build. From the older builds it reads only `configurations.json`, `checksums.sha256` and the patches, and builds older than the `oldest_patches` date in `builds/latest.json` are not read at all. After each run you can delete what the server no longer reads:

```bash
latest=/srv/immich-mirror/builds/latest.json
newest=$(sed -n 's/.*"latest": *"\([^"]*\)".*/\1/p' "$latest")
oldest=$(sed -n 's/.*"oldest_patches": *"\([^"]*\)".*/\1/p' "$latest")
# Skip the clean-up if latest.json could not be read, so a broken copy never deletes the newest build.
if [ -n "$newest" ] && [ -n "$oldest" ]; then
  find /srv/immich-mirror/builds -mindepth 2 -type f -not -path "*/builds/$newest/*" \
    -not -name configurations.json -not -name checksums.sha256 -not -name patch.gcpatch -delete
  for dir in /srv/immich-mirror/builds/*/; do
    if [[ "$(basename "$dir")" < "$oldest" ]]; then rm -rf "$dir"; fi
  done
fi
```

On the planet build from October 2026, a run copied:

| Dataset              | Each run copies | Each older build keeps |
| :------------------- | :-------------- | :--------------------- |
| Cities               | 95 MiB          | 0.26 MB                |
| Places and landmarks | 315 MiB         | 0.64 MB                |
| Streets              | 2.26 GiB        | 1.9 MB                 |
| Street addresses     | 6.90 GiB        | 4.0 MB                 |
| Maximum quality      | 7.48 GiB        | 4.5 MB                 |

Mount the folder read-only into every server container and use a `file://` URL.

```yaml title="docker-compose.yml"
services:
  immich-server:
    volumes:
      - /srv/immich-mirror:/mirror:ro
    environment:
      IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_UPDATES: mirror
      IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_MIRROR_URL: file:///mirror
```

You can also serve the folder over HTTP on your network and use its URL.

### Proxies and private certificate authorities

The server downloads the dataset with the HTTP client built into Node.js, which ignores the `HTTP_PROXY` and `HTTPS_PROXY` variables unless `NODE_USE_ENV_PROXY` is set. To reach the mirror through a proxy, set these variables on the server containers:

```yaml title="docker-compose.yml"
services:
  immich-server:
    environment:
      NODE_USE_ENV_PROXY: '1'
      HTTPS_PROXY: http://proxy.example.com:3128
      NO_PROXY: localhost,127.0.0.1,immich-machine-learning
```

The proxy then applies to every HTTP request of the server, so list the machine learning container and other local services in `NO_PROXY`.

For a mirror or proxy with a certificate from a private certificate authority, mount the certificate authority's PEM file and set `NODE_EXTRA_CA_CERTS` to its path in the container, for example `/certs/ca.pem`.

## Re-geocoding photos

New and edited photos get their places during metadata extraction. Photos you already have keep the places stored for them until you look them up again.

- **Administration → Job Queues → Geocoding** has two actions. **Missing** looks up the photos with GPS coordinates that have no answer from the selected dataset, including photos named by GeoNames or by another dataset. **All** looks up every photo with GPS coordinates again. While the dataset stays the same, only photos whose places change are written, so phones sync only those photos. After you change the dataset, the first run writes every photo with GPS coordinates, and phones sync the metadata of all of them again. The **Geocoding** concurrency is under **Job Settings** and defaults to 1.
- When you change the dataset in the settings, you can tick **Re-geocode all photos**. Immich remembers the request while the new dataset installs and starts **All** once it is ready. Choosing another dataset or turning reverse geocoding off drops the request.
- After an upgrade, each admin sees a **Place names** step the next time they sign in. It shows the dataset in use, lets you choose another one and offers the same **Re-geocode all photos** option. It saves only what you change.

On a 36-core test server with SSD storage, **Missing** looked up 100,000 photos with the Cities dataset in 44 seconds. Expect several times longer on a small server or on hard disks, and longer for the larger datasets. With **Street addresses** on the Raspberry Pi 4 class board, a lookup took about 90 ms, or about 2.5 hours per 100,000 photos.

## Network filesystems

Lookups read the dataset files at random. Keep the dataset folder on a local disk, ideally an SSD. If `UPLOAD_LOCATION` is on a network share, set `IMMICH_GEOCODER_LOCATION` to a local folder mounted into every server container. The dataset status shows a warning while the folder is on NFS or SMB.

When multiple hosts share a dataset folder, its file locks must be visible to all hosts. On NFS, enable server locks and avoid `nolock`, `local_lock=all` and `local_lock=flock`. On SMB, enable byte-range locking and avoid `nobrl`. On mounts without shared locks, the workers report a warning and keep only the current and the previous dataset. Use these mounts with a single Docker host. A reader on that host that still holds the previous dataset delays the next update until it releases it.

## Backups

The dataset folder is a cache that the server can download again, so leave it out of your backups. It contains a `CACHEDIR.TAG` file, which backup tools can use to skip it, for example `restic backup --exclude-caches`, `borg create --exclude-caches` or `tar --exclude-caches`. FUTO backups and the media integrity checks skip it too. Without the folder, a restored server answers from the Cities dataset in the image and, with updates on, downloads the selected dataset again.

The places of your photos are stored in the database. With the Cities dataset, the geocoding columns add about 265 bytes to the database row of each photo with GPS coordinates, or about 250 MiB per million photos, measured on 7,115 photo-like points. The larger datasets store more fields, such as the landmark, suburb, road and postcode. Looking up photos again writes new row versions, which autovacuum frees for reuse after the run.

## Attribution

Place names come from OpenStreetMap, © OpenStreetMap contributors, under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Immich shows the credit next to the places in the photo details, the map and location picker, Places, Explore, Landmarks, slideshows, memories, public shared links that show metadata, and the mobile app.

Depending on the dataset, other sources such as GeoNames, the US Census Bureau's TIGER/Line, Ordnance Survey Code-Point Open and Wikidata contribute. **Place data** in the reverse geocoding settings and in the **About** dialog lists the sources of the dataset in use with their licenses and notices. The image carries the license texts with the Cities dataset in `/build/geocoder/cities`.

## Upgrading from GeoNames

Earlier versions imported the GeoNames and Natural Earth data into Postgres at startup. The server image now carries the Cities dataset instead, and the upgrade drops the GeoNames tables and their import state.

- Place names now come from OpenStreetMap. The city, state or country of a new photo can differ from what Immich assigned before, and so can the names of photos you re-geocode. Existing photos keep their names until you re-geocode them from **Job Queues → Geocoding**, where **Missing** covers every photo that still has names from GeoNames.
- Explore shows the **Countries** row only once a photo has a place from the new dataset, and **Landmarks** only for photos geocoded by a dataset with landmarks, such as **Places and landmarks**. Photos named by GeoNames count for neither, so right after an upgrade both rows stay empty until new uploads arrive or a **Missing** run has covered your library.
- The server now checks the [dataset mirror](#dataset-mirror) run by FUTO when it starts and once a day. The first check usually downloads the Cities dataset in full, about 94 MiB, and later checks about 100 KB a day. Set **Dataset updates** to **Off** to keep the server from contacting the mirror.
- Workflow region filters match the saved names exactly and keep the values you set. Check the location of a photo and update the region values of a workflow if its names changed.
- Place search with the bundled Cities dataset matches English and default place names only. GeoNames search also matched alternate names, so searches such as "München" or "Moskva" may no longer find the city. Try "Munich" or "Moscow".
- `GET /system-metadata/reverse-geocoding-state` is deprecated. It returns the build date and name of the serving dataset. Use `GET /admin/geocoder/status` instead.
