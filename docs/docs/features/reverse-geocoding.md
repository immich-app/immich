# Reverse geocoding

Immich supports local [reverse geocoding](https://en.wikipedia.org/wiki/Reverse_geocoding) and place search using a place dataset built from [OpenStreetMap](https://www.openstreetmap.org/copyright) data. The Cities dataset is bundled in the server image, so lookups and place search work on your own server from the first start, also without internet access. **Reverse geocoding** under **Administration → Settings → Map & GPS** turns lookups, place search, re-geocode requests and dataset updates on or off.

## Upgrading from GeoNames

Earlier versions imported the GeoNames and Natural Earth data into Postgres. Upgrading drops those tables and the import state.

- Place names now come from OpenStreetMap. The city, state or country of a new photo can differ from what Immich assigned before, and so can the names of photos you re-geocode. Existing photos keep their names until you re-geocode them from **Jobs → Geocoding**, where **Missing** covers every photo that still has names from GeoNames.
- Explore shows the **Countries** row only once a photo has a place from the new dataset, and **Landmarks** only for photos geocoded by a preset with landmarks, such as **Places and landmarks**. Photos named by GeoNames count for neither, so right after an upgrade both rows stay empty until new uploads arrive or a **Missing** run has covered your library. On a 36-core test server with SSD storage, Missing re-geocoded 100,000 photos with the Cities dataset in 44 seconds, so a library of a million photos takes about 8 minutes there. Expect it to take several times longer on a small server or on hard disks.
- Workflow region filters match the saved names exactly and keep the values you set. Check the location of a photo and update the region values of a workflow if its names changed.
- Place search with the bundled Cities dataset matches English and default place names only. GeoNames search also matched alternate names, so searches such as "München" or "Moskva" may no longer find the city. Try "Munich" or "Moscow".
- `GET /system-metadata/reverse-geocoding-state` is deprecated. It returns the build date and name of the serving dataset. Use `GET /admin/geocoder/status` instead.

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
