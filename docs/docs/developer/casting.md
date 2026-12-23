---
title: Casting architecture
sidebar_position: 4
---

# Casting architecture

Immich's web and mobile apps support casting photos and videos to a Chromecast device. Such Cast devices run a "receiver" app that fetches photos and videos directly from the Immich server. The user controls the Cast device through the sender app and navigates between photos and videos which is then reflected on the screen.

## Components and data flow

1. The user clicks the Cast button on the sender (i.e. mobile or web app)
2. The sender discovers available Cast devices and presents a list to the user
3. The user selects a Cast device
4. The sender sends the receiver application ID to the Cast device: the local override if set, otherwise the ID from the server's system config
5. The Cast device connects to Google's server and queries for the application URL using the application ID
6. The sender creates a temporary Immich session for each photo or video it casts (15 minutes plus the video duration, when known) and adds its token as the `sessionKey` query parameter to that asset's media URLs. See [Session permissions](#session-permissions).
7. When the user selects a photo or video on the sender device, the preview URL of this media is sent to the Cast device together with the session key
8. The receiver requests the media from the Immich server over HTTPS. Asset media responses with a `sessionKey` include headers that allow the receiver's cross-origin request.

## Immich custom receiver

For performance reasons, Immich uses a Custom Receiver application since the other options did not give us enough control over the receiver application. Performance was an important consideration for this since the custom app allows us to preload next and previous assets, greatly speeding up the navigation.

For a photo, the sender sends `SHOW_PHOTO` with the current photo's URL, optional previous and next photo URLs, and an optional thumbnail fallback URL. The receiver fetches and displays the current photo, preloads its neighbors, and responds with `PHOTO_READY` or `PHOTO_ERROR`. While a photo loads, the receiver keeps the previous photo or the last video frame on screen. When the new photo is next to the one on screen, it slides in from the right for the next photo and from the left for the previous one. `CLEAR_PHOTO` clears the display. While casting a video, the sender sends `PRELOAD_PHOTOS` with the optional previous and next photo URLs, so the receiver can switch from the video to an adjacent photo immediately. `PRELOAD_PHOTOS` can also carry a `nearby` list with photos up to three steps away in each direction, nearest first. The receiver loads these one at a time once the selected photo is ready, and keeps up to seven prepared photos in memory. The receiver is hosted centrally and loads media directly from each Immich server, so it does not require photo URLs to match its own origin. It accepts only absolute HTTP or HTTPS URLs whose path starts with `/api/assets/`. The fallback and neighbor URLs must share the current photo's origin.

Videos use the standard Cast media namespace. The sender loads a one-item queue with repeat enabled and marks the video with `immichLoop` in the media's custom data; the custom receiver uses that flag to loop its video element. Cast first sends a direct playback or original-media URL. If loading or playback fails, the sender retries once using the asset's HLS main playlist, resuming from the last known position. The original `contentId` is retained while `contentUrl` points at HLS, so sender controls continue tracking the same asset. Real-time transcoding must be enabled on the server and the asset must have streaming metadata; otherwise the HLS attempt fails normally.

The receiver uses the Shaka HLS player built into the Cast Application Framework with fragmented MP4 segments. Its manifest and segment request hooks add the Cast session token only to URLs inside the selected asset's streaming path. It releases HLS sessions on media changes, stop, errors, and receiver shutdown. It periodically sends a HEAD request for the last segment to keep the session alive while paused or looping buffered media, without downloading that segment again. Authentication still expires after its allotted duration; a prolonged pause or repeated looping beyond that window requires reloading the video.

## Session permissions

The receiver never gets the user's own session. Each cast asset has its own session, which is limited in two ways:

- It only has the `asset.view` permission. It can load thumbnails, previews, and video streams, but it cannot download originals or read any other part of the API.
- It only works for the asset it was created for. The server rejects requests for any other asset.

Adjacent photos are preloaded, so they have their own sessions too. When an asset is no longer selected or adjacent, or when the user disconnects, the sender deletes its session after 10 seconds. The delay gives the receiver time to release its HLS session. If the sender closes before that, the session expires on its own.

Because these sessions cannot download originals, casting always uses the playback URL for videos, even when the web viewer is set to play the original video.

## Local development

The receiver application must be hosted on a publicly available location for all Immich instances to reach. Immich hosts a central application at (URL to be determined), hosted as static assets on a Cloudflare Worker. This application is registered on the (Google Cast SDK Developer Console)[https://cast.google.com/publish/] under the Immich-managed account.

When developing the custom receiver app, do the following steps:

1. Create a Google Cast Developer Account in the [Google Cast SDK Developer Console](https://cast.google.com/publish/). Google charges a one-time, non-refundable **$5 USD registration fee**. Complete the account details and allow up to 48 hours for registration to finish.
2. Set up your Cast device with the Google Home app and connect it to the same Wi-Fi network as your computer.
3. In the Developer Console, choose **Add new application** and select **Custom Receiver**. Enter the receiver URL `https://your-immich-host/cast/receiver.html` and save. Record the application ID assigned by Google.
4. Register your Cast device in the same Developer Console: choose **Add new device**, enter its serial number and a description, then save. Wait at least 15 minutes for registration, then restart the device.
5. Ensure the Cast device can reach the receiver page and media URLs over HTTPS.
6. To use the receiver for everyone on a server, enter the application ID under **Administration > Settings > Server Settings > Cast receiver application ID**. Both apps read it from the server config.
7. To use it only in one browser, enter it under **Account Settings > Features > Cast > Receiver application ID override**. It is saved in that browser's local storage and takes precedence over the server setting.
8. To use it only on one mobile device, enter it under **Settings > Advanced > Receiver application ID override**. This is stored locally on that device and takes precedence over the server setting.

## Testing

Unfortunately, automated testing is not possible with casting, so we have to do these test scenarios manually. A few acceptance tests are listed here and should be done from both web, Android, and iOS:

- Start casting and confirm the Cast picker opens and launches the custom Immich receiver and it loads the Immich splash screen.
- Cast a photo. Confirm it loads, then navigate to the previous and next photos using the sender. Navigate quickly across several photos and confirm the receiver ends on the selected photo. There should be no black frames between loading photos, and photos should slide in from the side the user navigates toward.
- With real-time transcoding enabled, cast a video the receiver cannot play directly. Confirm it retries as HLS, adapts quality, and supports seeking. Pause for more than five minutes and resume, then switch to a photo and confirm the HLS session is released. Repeat with transcoding disabled and confirm the failure does not cause repeated retries.
- Cast a video longer than 15 minutes and confirm authenticated segment requests continue for the full video.
- Cast a video. Confirm it plays, loops at the end, and responds to play, pause, seek, and stop actions from the sender.
- While playing a video, it should display the video thumbnail on the client device as a static image and not play the video locally.
- While playing a video from Android, changing the device volume should change the cast volume.
- Switch between photos and videos during an active session. Confirm the previous media stops and does not replace or interrupt the newly selected asset. Going from a video to a photo should not show the Immich splash screen or a black frame.
- Disconnect from the sender and from the Cast device, then reconnect. Confirm the receiver name and current casting state recover correctly.
- Make the Immich server inaccessible for the Cast device, but not the Immich client. When casting, it should not fail silently but show clear error message.

Another complication is the difference between different Cast device generations. Care must be taking when making changes since the device you are testing on might be different to the devices used by our users.
