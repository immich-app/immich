# Custom map styles

You may decide that you'd like to modify the style document which is used to
draw the maps in Immich. In addition to visual customization, this also allows
you to pick your own map tile provider instead of the default one. The default
`style.json` for [light theme](https://tiles.immich.cloud/v1/style/light.json)
and [dark theme](https://tiles.immich.cloud/v1/style/dark.json)
can be used as a basis for creating your own style.

There are several sources for already-made `style.json` map themes, as well as
online generators you can use.

1. In **Immich**, navigate to **Administration --> Settings --> Map & GPS Settings** and expand the **Map Settings** subsection.
2. Paste the link to your JSON style in either the **Light Style** or **Dark Style**. (You can add different styles which will help make the map style more appropriate depending on whether you set **Immich** to Light or Dark mode.)
3. Save your selections. Reload the map, and enjoy your custom map style!

## Use MapTiler to build a custom style

Customizing the map style can be done easily using MapTiler, if you do not want to write an entire JSON document by hand.

1. Create a free account at https://cloud.maptiler.com
2. Once logged in, you can either create a brand new map by clicking on **New Map**, selecting a starter map, and then clicking **Customize**, OR by selecting a **Standard Map** and customizing it from there.
3. The **editor** interface is self-explanatory. You can change colors, remove visible layers, or add optional layers (e.g., administrative, topo, hydro, etc.) in the composer.
4. Once you have your map composed, click on **Save** at the top right. Give it a unique name to save it to your account.
5. Next, **Publish** your style using the **Publish** button at the top right. This will deploy it to production, which means it is able to be exposed over the Internet. MapTiler will present an interactive side-by-side map with the original and your changes prior to publication.<br/>![MapTiler Publication Settings](img/immich_map_styles_publish.webp)
6. MapTiler will warn you that changing the map will change it across all apps using the map. Since no apps are using the map yet, this is okay.
7. Clicking on the name of your new map at the top left will bring you to the item's **details** page. From here, copy the link to the JSON style under **Use vector style**. This link will automatically contain your personal API key to MapTiler.

## Content security policy

By default, the bundled [helmet](/install/environment-variables.md) policy only lets the map load from Immich's own tile servers. To use a custom style, point `IMMICH_HELMET_FILE` at your own helmet file and add the host of the style, and every host it loads tiles, sprites and fonts from, to `connect-src`.

### Adding MapTiler

If you used MapTiler to create a custom style above, you'll need to add it to your helmet file. 
This guide assumes you are running Immich in Docker.

1. Download [`helmet.json`](https://github.com/immich-app/immich/blob/main/server/helmet.json) into a directory of your choice (e.g. `./immich-app`).

```bash title="Get helmet.json"
wget -O helmet.json https://raw.githubusercontent.com/immich-app/immich/refs/heads/main/server/helmet.json
```

2. Edit `docker-compose.yml` and mount the `helmet.json` file to the container.

```diff title="Replace /location/of/helmet.json"
  immich-server:
    container_name: immich_server
    image: ghcr.io/immich-app/immich-server:${IMMICH_VERSION:-release}
    # extends:
    #   file: hwaccel.transcoding.yml
    #   service: cpu # set to one of [nvenc, quicksync, rkmpp, vaapi, vaapi-wsl] for accelerated transcoding
    volumes:
      # Do not edit the next line. If you want to change the media storage location on your system, edit the value of UPLOAD_LOCATION in the .env file
      - ${UPLOAD_LOCATION}:/data
+     - /location/of/the/helmet.json:/helmet.json:ro
      - /etc/localtime:/etc/localtime:ro
```

3. Update the `IMMICH_HELMET_FILE` env variable to point towards `/helmet.json`. For example in your `.env`:

```diff
+ IMMICH_HELMET_FILE=/helmet.json
```

4. Edit `helmet.json` and add the MapTiler API domains

```diff
      "connect-src": [
        "'self'",
        "blob:",
        "https://pay.futo.org",
        "https://static.immich.cloud",
        "https://tiles.immich.cloud",
+       "https://api.maptiler.com"
      ],
      "worker-src": ["'self'", "blob:"],
+     "frame-src": ["'self'", "https://api.maptiler.com"],
```

5. Restart Immich for the changes to take effect (`docker compose up -d`).