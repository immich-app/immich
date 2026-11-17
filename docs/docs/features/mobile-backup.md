---
sidebar_position: 1
---

# Mobile backup

## Overview

Immich supports uploading photos and videos from your mobile device to the server automatically.

When backup is enabled, Immich will upload new photos and videos from selected albums when you open or resume the app, as well as periodically in the background.

<img
src={require('./img/enable-backup-button.webp').default}
width="400px"
title="Upload button"
/>

## General features

### Backup albums selection

<img
src={require('./img/backup-album-selection.webp').default}
width="400px"
title="Backup album selection"
/>

You can select which albums on your mobile device to back up to the server. You can also exclude specific albums (by double-tapping on them) from being backed up. This is useful for iOS users since assets can belong to multiple albums. For example, you may want to back up all assets except those in the "Videos" album.

### Deduplication

When you first select albums for backup, Immich calculates a checksum for each file's content. This checksum identifies assets already on the server—whether uploaded via CLI, web interface, or another device. Files matching existing assets are skipped, preventing duplicate uploads and saving bandwidth.

### Networking requirements

By default, Immich will only upload photos and videos when connected to Wi-Fi. You can change this behavior in the backup settings page.

<img
src={require('./img/backup-options.webp').default}
width="400px"
title="Upload button"
/>

### Backup album synchronization

<img
src={require('./img/backup-album-sync.webp').default}
width="400px"
title="Backup album synchronization option"
/>

When enabled, Immich automatically creates albums on the server that mirror the albums on your mobile device. Photos and videos are organized into these server-side albums to match your device's album structure, making it easy to find and browse your content the same way you do on your phone.

This is a one-way sync from your device to the server. You can enable this feature at any time and use the **Reorganize into album** button to backfill existing uploads into their corresponding albums.

### Sync deleted photos and videos

With **Deleted on device** enabled in the backup options, photos and videos that are deleted or moved out of the albums selected for backup outside of Immich, like in the gallery or a file manager, are moved to the server trash as well. The option is off by default, needs full access to the photo library and only covers deletions made while it is on.

- A deletion is listed under **Deletions** on the backup page and sent by the first sync that runs 15 minutes later. 50 or more at once wait there until you confirm them.
- Restoring a photo on the same device, or moving it back into an album selected for backup, restores its server copy while that is still in the trash.
- Moving a photo between albums selected for backup is not a deletion. Moving it anywhere else is, for example into a new folder, onto the SD card or into a folder with a `.nomedia` file. So are renaming a backed-up folder on Android and a cleanup by another app.
- Photos and videos removed by Immich itself, like with [Free Up Space](/features/mobile-app#free-up-space), stay on the server.
- The server copy is trashed even if another device still has the photo.
- On iOS, deletions in iCloud Shared Albums are only synced with **Deleted in iCloud Shared Albums** on, since photos there also disappear when another member removes them.

:::warning Hidden photos on iOS
Apps can't see hidden photos while the Hidden album is locked, which is the default. A backed-up photo that you hide therefore counts as deleted. Restore it from the server trash to keep it.
:::

## Platform specific features

### Android

<img
src={require('./img/android-backup-options.webp').default}
width="400px"
title="Android backup options"
/>

- It is a well-known problem that some Android models are very strict with battery optimization settings, which can cause a problem with the background worker. Please visit [Don't kill my app](https://dontkillmyapp.com/) for a guide on disabling this setting on your phone.
- You can allow the background task to run only when the device is charging.
- You can set the minimum delay from the time a photo is taken to when the background upload task will run.

### iOS

- You must enable **Background App Refresh** for the app to work in the background. You can enable it in the Settings app under General > Background App Refresh.

<div style={{textAlign: 'center'}}>
<img src={require('./img/background-app-refresh.webp').default} width="30%" title="background-app-refresh" />
</div>

- iOS automatically manages background tasks; the app cannot control when the background upload task will run. The more frequently you open the app, the more often background tasks will run.

#### iCloud backup

Local albums containing assets from iCloud and marked for backup in Immich will be pulled from iCloud and temporarily stored in the app's cache folder. Once the hashing and uploading process is completed, the temporary files will be emptied.

This process may consume additional data and storage space on your device, especially if you have a large number of photos and videos in iCloud. Please ensure you have sufficient storage space and monitor your data usage if you are not connected to Wi-Fi.
