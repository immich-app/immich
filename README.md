<p align="center"> 
  <br/>
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/License-AGPL_v3-blue.svg?color=3F51B5&style=for-the-badge&label=License&logoColor=000000&labelColor=ececec" alt="License: AGPLv3"></a>
  <a href="https://discord.immich.app">
    <img src="https://img.shields.io/discord/979116623879368755.svg?label=Discord&logo=Discord&style=for-the-badge&logoColor=000000&labelColor=ececec" alt="Discord"/>
  </a>
  <br/>
  <br/>
</p>

<p align="center">
  <picture>
    <img
      src="design/immich-logo-stacked-light.svg"
      alt="Immich Logo"
      width="300"
    />
  </picture>
</p>
<h3 align="center">High performance self-hosted photo and video management solution</h3>
<br/>
<a href="https://immich.app">
<img src="design/immich-screenshots.png" title="Main Screenshot">
</a>
<br/>

<p align="center">
  <a href="readme_i18n/README_ca_ES.md">Català</a>
  <a href="readme_i18n/README_es_ES.md">Español</a>
  <a href="readme_i18n/README_fr_FR.md">Français</a>
  <a href="readme_i18n/README_it_IT.md">Italiano</a>
  <a href="readme_i18n/README_ja_JP.md">日本語</a>
  <a href="readme_i18n/README_ko_KR.md">한국어</a>
  <a href="readme_i18n/README_de_DE.md">Deutsch</a>
  <a href="readme_i18n/README_nl_NL.md">Nederlands</a>
  <a href="readme_i18n/README_tr_TR.md">Türkçe</a>
  <a href="readme_i18n/README_zh_CN.md">简体中文</a>
  <a href="readme_i18n/README_zh_TW.md">正體中文</a>
  <a href="readme_i18n/README_uk_UA.md">Українська</a>
  <a href="readme_i18n/README_ru_RU.md">Русский</a>
  <a href="readme_i18n/README_bg_BG.md">Български</a>
  <a href="readme_i18n/README_pl_PL.md">Polski</a>
  <a href="readme_i18n/README_pt_BR.md">Português Brasileiro</a>
  <a href="readme_i18n/README_sv_SE.md">Svenska</a>
  <a href="readme_i18n/README_ar_JO.md">العربية</a>
  <a href="readme_i18n/README_vi_VN.md">Tiếng Việt</a>
  <a href="readme_i18n/README_th_TH.md">ภาษาไทย</a>
  <a href="readme_i18n/README_ml_IN.md">മലയാളം</a>
</p>


> [!WARNING]
> ⚠️ Always follow [3-2-1](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) backup plan for your precious photos and videos!
> 
 

> [!NOTE]
> You can find the main documentation, including installation guides, at https://immich.app/.

## Fork changes

These are the changes on this fork's `main` (`mhmodsayid/immich`). Each one is something added here: a feature, a bug fix, a merge, or a local setup change.

### Refresh albums from the external library

New feature. Commit `a6f3eb1e4`, brought onto `main` by merge `a627f53f2` (pull request 6).

A Sync button was added on the albums list, next to Create album, and on a single album page for editors. The album page uses the sync icon in the top bar. On a narrow window the albums list hides the word Sync and shows only the icon.

How it works:

1. The click calls `handleScanAllLibraries({ wait: true })` in `web/src/lib/services/library.service.ts`.
2. That runs `scanAllLibrariesMutation`, which starts a scan of every library. If the scan does not succeed, it stops there.
3. When the scan starts, `waitForLibraryQueueIdle` asks for the queues every 500 ms, with `staleTime: 0` so it does not reuse a cached snapshot. It looks for the queue named `QueueName.Library`.
4. The queue counts as busy while `active + waiting + delayed` is greater than 0. The wait does not end on the first idle reading, because the job may not be visible yet. It returns after it has seen the queue busy, or after 2 seconds. It gives up after 60 seconds. If the queue request keeps failing for more than 3 seconds, it returns so the album reload still runs.
5. The albums list then calls `invalidateAlbums()`, which drops the album query cache and loads the list again.
6. The album page reloads that album, then calls `timelineManager.forceReload()`. Invalidating the album query does not rebuild the photo grid. `forceReload` resets the timeline init task, runs init again with the options the timeline already has, updates the viewport, and rebuilds the scrubber months. Transitions stay off during that rebuild. If the timeline was never initialized, it returns immediately.

The button stays disabled while `isSyncing` is true, so a second click does nothing. The admin "scan all libraries" action is still fire-and-forget. Only these Sync buttons pass `wait: true`.

Merge `370352a15` is the update onto current `main`. Immich had moved album loading onto the query client. This merge keeps the same Sync behavior and wires it to `scanAllLibrariesMutation`, `getQueuesQuery`, and `invalidateAlbums` instead of the older SDK helpers.

### Album delete warning

Part of the same feature. The existing delete dialog uses `album_delete_confirmation_description` in `i18n/en.json`. That text now says that if the album is mapped to a folder in the external library, that folder and its files are permanently removed from disk. The sentence about shared albums is still there. No dialog component was changed.

### Writable library mount

Part of the same feature. `admin.library_writable_mount_description` was added to `i18n/en.json`. The library admin page (`web/src/routes/admin/library-management/[id]/+layout.svelte`) shows it as muted text above the folder list. It says the library used as default storage needs a writable Docker mount, or creating albums and uploading photos will fail.

### Dev proxy keeps the browser host

Bug fix. Commit `e4f566858`.

`web/vite.config.ts` sets the dev proxy `changeOrigin` to `false`. With `true`, Vite rewrites `Host` to `immich-server:2283` while the browser `Origin` stays `http://localhost:3000`. Cookie sessions with no bearer token are rejected when those hosts differ, and the UI stays on "failed to connect to server". Leaving the browser host in place lets the websocket connect. After changing this file, restart `immich_web`.

The same commit adds `.cursor/rules/dev-startup.mdc`, which records how this Windows checkout is started and the startup fixes from 2026-11-29.

### Docker entry scripts stay LF

Bug fix. Commit `9cb18de03`.

`.gitattributes` already forced LF for `*.sh`. The dev entry scripts in `server/bin` and `web/bin` have no extension, so a Windows checkout was saving them as CRLF. The container then failed looking for `bash\r`. These two lines keep those scripts on LF:

```
server/bin/* text eol=lf
web/bin/* text eol=lf
```

### CI jobs that only run upstream

Bug fix for this fork's checks. Commits `ce8755451` and `f5723df52`.

Some workflows use runners or secrets that exist only on `immich-app/immich`. On this fork they failed. Each of these jobs now runs only when `github.repository == 'immich-app/immich'`:

- Web lint in `.github/workflows/test.yml` (`runs-on: mich`)
- Dart analysis in `.github/workflows/static_analysis.yml`
- Android and iOS signing in `.github/workflows/build-mobile.yml`
- The changelog label check in `.github/workflows/pr-label-validation.yml`

`f5723df52` also formatted the album and library files so Prettier accepts them. That formatting is inside the feature files above.

### Local workspace files stay out of the app

Setup change. Commit `0379ad6f8`.

`docker/.gitignore` ignores `docker-compose.override.yml` as well as `.env`, so the local Compose override is not committed. `.cursor/rules/project-summary.mdc` is the project map for this checkout.

## Links

- [Documentation](https://docs.immich.app/)
- [About](https://docs.immich.app/overview/introduction)
- [Installation](https://docs.immich.app/install/requirements)
- [Roadmap](https://immich.app/roadmap)
- [Demo](#demo)
- [Features](#features)
- [Fork changes](#fork-changes)
- [Translations](https://docs.immich.app/developer/translations)
- [Contributing](https://docs.immich.app/overview/support-the-project)

## Demo

Access the demo [here](https://demo.immich.app). For the mobile app, you can use `https://demo.immich.app` for the `Server Endpoint URL`.

### Login credentials

| Email           | Password |
| --------------- | -------- |
| demo@immich.app | demo     |

## Features

| Features                                     | Mobile | Web |
| :------------------------------------------- | ------ | --- |
| Upload and view videos and photos            | Yes    | Yes |
| Auto backup when the app is opened           | Yes    | N/A |
| Prevent duplication of assets                | Yes    | Yes |
| Selective album(s) for backup                | Yes    | N/A |
| Download photos and videos to local device   | Yes    | Yes |
| Multi-user support                           | Yes    | Yes |
| Album and Shared albums                      | Yes    | Yes |
| Scrubbable/draggable scrollbar               | Yes    | Yes |
| Support raw formats                          | Yes    | Yes |
| Metadata view (EXIF, map)                    | Yes    | Yes |
| Search by metadata, objects, faces, and CLIP | Yes    | Yes |
| Administrative functions (user management)   | No     | Yes |
| Background backup                            | Yes    | N/A |
| Virtual scroll                               | Yes    | Yes |
| OAuth support                                | Yes    | Yes |
| API Keys                                     | N/A    | Yes |
| LivePhoto/MotionPhoto backup and playback    | Yes    | Yes |
| Support 360 degree image display             | No     | Yes |
| User-defined storage structure               | Yes    | Yes |
| Public Sharing                               | Yes    | Yes |
| Archive and Favorites                        | Yes    | Yes |
| Global Map                                   | Yes    | Yes |
| Partner Sharing                              | Yes    | Yes |
| Facial recognition and clustering            | Yes    | Yes |
| Memories (x years ago)                       | Yes    | Yes |
| Offline support                              | Yes    | No  |
| Read-only gallery                            | Yes    | Yes |
| Stacked Photos                               | Yes    | Yes |
| Tags                                         | No     | Yes |
| Folder View                                  | Yes    | Yes |

## Translations

Read more about translations [here](https://docs.immich.app/developer/translations).

<a href="https://hosted.weblate.org/engage/immich/">
<img src="https://hosted.weblate.org/widget/immich/immich/multi-auto.svg" alt="Translation status" />
</a>

## Repository activity

![Activities](https://repobeats.axiom.co/api/embed/9e86d9dc3ddd137161f2f6d2e758d7863b1789cb.svg "Repobeats analytics image")

## Contributors

<a href="https://github.com/immich-app/immich/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=immich-app/immich" width="100%"/>
</a>
