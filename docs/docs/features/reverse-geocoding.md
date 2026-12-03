# Reverse geocoding

Immich supports local [reverse geocoding](https://en.wikipedia.org/wiki/Reverse_geocoding) using data from the [GeoNames](https://www.geonames.org/) geographical database. This data is loaded into the Postgres database on each minor version upgrade, allowing all queries to be run on your own server.

## Geocoder dataset cache

When `reverseGeocoding.geocoder.enabled` is enabled, each server worker opens the live dataset or the Cities seed under `IMMICH_BUILD_DATA/geocoder/cities`. The dataset updater fetches from the configured mirror. Set the mirror URL to an empty string for offline use. The admin status is available at `GET /admin/geocoder/status`.

The cache defaults to `<media>/geocoder`. Use `IMMICH_GEOCODER_LOCATION` to place it on a dedicated volume shared by the API and microservices workers. FUTO backups and the media integrity crawl exclude this cache. Allow space for the serving generation, its replacement and patch or search-index scratch files.

## Extraction

During EXIF extraction, assets with latitudes and longitudes are reverse geocoded to determine their city, state, and country.

## Usage

Data from a reverse geocode is displayed in the image details, and used in [smart search](/features/searching.md).

<img src={require('./img/reverse-geocoding-mobile3.webp').default} width='33%' title='Reverse Geocoding' />
<img src={require('./img/reverse-geocoding-mobile1.webp').default} width='33%' title='Reverse Geocoding' />
<img src={require('./img/reverse-geocoding-mobile2.webp').default} width='33%' title='Reverse Geocoding' />

When multiple hosts share a geocoder volume, its file locks must be visible to all hosts. On NFS, enable server locks and avoid `nolock`, `local_lock=all` and `local_lock=flock`. On SMB, enable byte-range locking and avoid `nobrl`. Workers report a warning and retain retired generations on network mounts where shared leases cannot be established.
