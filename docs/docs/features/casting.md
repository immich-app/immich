# Chromecast support

Immich supports Google's Cast protocol so that photos and videos can be cast to devices such as a Chromecast and a Nest Hub from the web and mobile apps.

## Enable Google Cast support

Google Cast support is disabled by default. The web UI uses Google-provided scripts and must retrieve them from Google servers when the page loads. This is a privacy concern for some and is thus opt-in.

Casting requires a custom receiver application ID. An administrator sets it in `Administration > Settings > Server Settings > Cast receiver application ID`, and the web and mobile apps use it for everyone on the server. See [receiver setup](../developer/casting.md#local-development).

Enable casting on the web through `Account Settings > Features > Cast > Google Cast`, or on mobile through `Settings > Cast > Enable Google Cast on this device`. You need to enable this setting on every client you want to cast from; it does not carry across devices.

The web and mobile settings screens also provide local receiver application ID overrides for development and troubleshooting. An override applies only to that browser or device, takes precedence over the server setting, and is not sent to the server.

<img src={require('./img/gcast-enable.webp').default} width="70%" title='Enable Google Cast Support' />

## Limitations

To use casting with Immich, there are a few prerequisites:

1. Your Immich instance must be accessed via HTTPS using a real TLS certificate. Self-signed certificates are not supported by the Google Cast SDK.
2. Your Cast device must be able to reach your instance over HTTPS and resolve its hostname.
3. Videos first use direct playback. If playback fails, Immich retries using HLS when real-time transcoding is enabled and streaming metadata is ready. HLS can adapt video quality to the connection, but uses server resources for transcoding.
4. The mobile app can cast photos and videos that are not uploaded yet. Videos are streamed directly from the phone, so the phone and the Cast device must be on the same network and able to reach each other. The Cast device must support the video's original format.
5. Cast authentication lasts for the video's known duration plus a 15-minute margin. Long pauses or repeated loops beyond this window require reloading the video.

If you have a proxy or authentication in front of your instance, casting will not work. If you are able, try exempting the cast device from the authentication proxy.
