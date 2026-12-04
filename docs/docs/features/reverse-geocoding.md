# Reverse geocoding

Immich supports local [reverse geocoding](https://en.wikipedia.org/wiki/Reverse_geocoding) using data from the [GeoNames](https://www.geonames.org/) geographical database. This data is loaded into the Postgres database on each minor version upgrade, allowing all queries to be run on your own server.

## Geocoder dataset cache

While reverse geocoding is enabled, each server worker opens the live dataset or the Cities seed under `IMMICH_BUILD_DATA/geocoder/cities`. Turning reverse geocoding off stops lookups, place search, re-geocode requests and dataset updates. By default the server checks the FUTO dataset mirror at `https://geoshenanigans-reverse-geocoding.t3.tigrisfiles.io/geocoder` for updates and larger presets. Set `reverseGeocoding.geocoder.updates` to `off` to keep serving the dataset you have, or configure the base URL of another compatible publisher. Use HTTPS for a remote publisher. Advanced deployments can use HTTP on a trusted network or a local `file://` mirror. The manifest and dataset come from the same source. URLs with credentials, query strings or fragments are rejected. The admin status is available at `GET /admin/geocoder/status`.

Choose the dataset under **Administration → Settings → Map & GPS → Reverse Geocoding**. Cities is included with Immich and works offline. Standard, Streets, Addresses and Max download from the dataset mirror once updates are on. Each card lists its download, its size on disk and the free space an install needs. **Customize** overrides single parts of a preset, such as the region. A regional selection leaves photos outside its coverage without a location. When you change the preset, you can tick **Re-geocode all photos**. Immich remembers the request while the new dataset installs and starts the Geocoding job's All action once it is ready. The status line shows the serving dataset, the latest check and any error, and **Update now** checks the mirror at once. The settings page and the About dialog list the sources of the serving dataset.

The cache defaults to `<media>/geocoder`. Use `IMMICH_GEOCODER_LOCATION` to place it on a dedicated volume shared by the API and microservices workers. FUTO backups and the media integrity crawl exclude this cache. Allow space for the serving generation, its replacement and patch or search-index scratch files.

When multiple hosts share a geocoder volume, its file locks must be visible to all hosts. On NFS, enable server locks and avoid `nolock`, `local_lock=all` and `local_lock=flock`. On SMB, enable byte-range locking and avoid `nobrl`. On mounts without shared locks, workers report a warning and keep only the current and previous generations. Use these mounts with a single Docker host. A reader on that host that still holds the older generation delays the next publication until it releases its lease.

## Extraction

During EXIF extraction, assets with latitudes and longitudes are reverse geocoded to determine their city, state, and country.

## Usage

Data from a reverse geocode is displayed in the image details, and used in [smart search](/features/searching.md).

<img src={require('./img/reverse-geocoding-mobile3.webp').default} width='33%' title='Reverse Geocoding' />
<img src={require('./img/reverse-geocoding-mobile1.webp').default} width='33%' title='Reverse Geocoding' />
<img src={require('./img/reverse-geocoding-mobile2.webp').default} width='33%' title='Reverse Geocoding' />
