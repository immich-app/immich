---
title: 'External library'
---

This guide walks you through adding an [External Library](/features/libraries/).
This guide assumes you are running Immich in Docker and that the files you wish to access are stored
in a directory on the same machine.

# Mount the directory into the containers.

:::tip[Docker Compose Builder]
You can also use the [Docker Compose Builder](https://immich.app/docker-compose-builder?storage.externalLibraries.0.path=&storage.externalLibraries.0.readOnly=true) instead.
:::

Edit `docker-compose.yml` to add one or more new mount points in the section `immich-server:` under `volumes:`.
If you want Immich to be able to delete the images in the external library or add metadata ([XMP sidecars](/features/xmp-sidecars/)), remove `:ro` from the end of the mount point.

```diff
immich-server:
    volumes:
        - ${UPLOAD_LOCATION}:/data
+       - /home/user/photos1:/home/user/photos1:ro
+       - /mnt/photos2:/mnt/photos2:ro # you can delete this line if you only have one mount point, or you can add more lines if you have more than two
```

Restart Immich by running `docker compose up -d`.

# Create the library

:::note[Info]
External library management requires administrator access and the steps below assume you are using an admin account.
:::

In the Immich web UI:

- click the **Administration** link in the upper right corner.
  ![Administration link](./img/administration-link.webp)

- Select the **External Libraries** tab and click the **Create Library** button
  ![Create Library button](./img/create-external-library.webp)

- In the dialog, select which user should own the new library
  ![Library owner dialog](./img/library-owner.webp)

- You are now entering the library management page.
  ![Library management page](./img/library-management-page.webp)

- Click `Add` in the Folder section to specify a path for scanning and enter **/home/user/photos1** as the path and click Add
  ![Add an import path](./img/edit-import-path.webp)

- Click the three-dots menu and select **Scan New Library Files**
  ![Scan New Library Files menu option](./img/scan-new-library-files.webp)

# Confirm jobs are running

- Click **Administration**
  ![Administration link](./img/administration-link.webp)

- Select the **Jobs** tab
  ![Jobs tab](./img/jobs-tab.webp)

- You should see non-zero Active jobs for
  Library, Generate Thumbnails, and Extract Metadata.
