import { Route } from '#lib/route.ts';
import type { MockData } from '#test/common/data.ts';
import { factory } from '#test/common/factories.ts';
import { adjacentAsset, adjacentYearMonths, yearMonthOf, yearMonthsOf } from '#test/common/timeline.ts';
import type { App } from '#test/medium/app.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { AssetTypeEnum, AssetVisibility, type AssetResponseDto } from '@immich/sdk';
import type { Locator, Page } from '@playwright/test';
import { DateTime } from 'luxon';

const addLivePhotoCandidates = (data: MockData) => {
  const photo = factory.asset({ fileCreatedAt: '2025-06-01T12:00:00.000Z' });
  const video = factory.asset({ type: AssetTypeEnum.Video, fileCreatedAt: '2025-06-01T12:00:01.000Z' });
  const livePhoto = factory.asset({ fileCreatedAt: '2025-05-01T12:00:00.000Z' });
  const motion = factory.asset({ type: AssetTypeEnum.Video, fileCreatedAt: '2025-05-01T12:00:01.000Z' });
  data.addAssets([photo, video, livePhoto, motion]);
  data.updateAsset(livePhoto.id, { livePhotoVideoId: motion.id });
  return { photo, video, livePhoto };
};

type Selectable = ReturnType<typeof addLivePhotoCandidates>;
type FailedAction = {
  action: string;
  operation: 'updateAssets' | 'updateAsset' | 'deleteAssets';
  toast: string;
  act: (app: App, assets: Selectable) => Promise<void>;
};

const selectOne = async (app: App, asset: AssetResponseDto, run: () => Promise<void>) => {
  await app.timeline.select(asset);
  await run();
};

const failedActions: FailedAction[] = [
  {
    action: 'favorite',
    operation: 'updateAssets',
    toast: 'errors.unable_to_add_remove_favorites',
    act: (app, { photo }) => selectOne(app, photo, () => app.timeline.selectionBar.favoriteButton.click()),
  },
  {
    action: 'archive',
    operation: 'updateAssets',
    toast: 'errors.unable_to_archive_unarchive',
    act: (app, { photo }) => selectOne(app, photo, app.timeline.selectionBar.archive),
  },
  {
    action: 'change date',
    operation: 'updateAssets',
    toast: 'errors.unable_to_change_date',
    act: (app, { photo }) =>
      selectOne(app, photo, async () => {
        await app.timeline.selectionBar.changeDate();
        await app.timeline.changeDate.confirmButton.click();
      }),
  },
  {
    action: 'change description',
    operation: 'updateAssets',
    toast: 'errors.unable_to_change_description',
    act: (app, { photo }) =>
      selectOne(app, photo, async () => {
        await app.timeline.selectionBar.changeDescription();
        await app.timeline.changeDescription.input.fill('Summer trip');
        await app.timeline.changeDescription.saveButton.click();
      }),
  },
  {
    action: 'change location',
    operation: 'updateAssets',
    toast: 'errors.unable_to_update_location',
    act: (app, { photo }) =>
      selectOne(app, photo, async () => {
        await app.timeline.selectionBar.changeLocation();
        await app.timeline.changeLocation.latitudeInput.fill('48.8566');
        await app.timeline.changeLocation.longitudeInput.fill('2.3522');
        await app.timeline.changeLocation.confirmButton.click();
      }),
  },
  {
    action: 'lock',
    operation: 'updateAssets',
    toast: 'errors.unable_to_save_settings',
    act: (app, { photo }) => selectOne(app, photo, app.timeline.selectionBar.moveToLockedFolder),
  },
  {
    action: 'link live photo',
    operation: 'updateAsset',
    toast: 'errors.unable_to_link_motion_video',
    act: (app, { photo, video }) =>
      selectOne(app, photo, async () => {
        await app.timeline.thumbnail(video).click();
        await app.timeline.selectionBar.linkLivePhoto();
      }),
  },
  {
    action: 'unlink live photo',
    operation: 'updateAsset',
    toast: 'errors.unable_to_unlink_motion_video',
    act: (app, { livePhoto }) => selectOne(app, livePhoto, app.timeline.selectionBar.unlinkLivePhoto),
  },
  {
    action: 'trash',
    operation: 'deleteAssets',
    toast: 'errors.unable_to_delete_assets',
    act: (app, { photo }) => selectOne(app, photo, app.timeline.selectionBar.trash),
  },
];

test.describe('timeline', () => {
  test.describe('/photos', () => {
    test('deep link to random assets and to the last asset', async ({ page, data, app }) => {
      const assets = data.addTimeline();
      for (const asset of [...data.sampleAssets(9), assets.at(-1)!]) {
        await page.goto(Route.photos({ at: asset.id }));
        await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      }
    });

    test('deep link focuses the asset', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos({ at: assets[300].id }));
      await expect(app.timeline.thumbnail(assets[300])).toBeFocused();
    });

    test('browser back returns to the viewed asset and scroll position', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      const [asset, next] = assets.slice(300, 302);
      await page.goto(Route.photos({ at: asset.id }));
      const scrollTopBefore = await app.timeline.scrollTop();

      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      await page.goBack();
      expect(Math.abs((await app.timeline.scrollTop()) - scrollTopBefore)).toBeLessThanOrEqual(1);

      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      await expect(page).toHaveURL(Route.viewAsset({ id: asset.id }));
      await app.viewer.nextButton.click();
      await app.viewer.waitForAsset(next);
      await expect(page).toHaveURL(Route.viewAsset({ id: next.id }));

      await page.goBack();
      await app.viewer.waitForAsset(asset);
      await page.goBack();
      await page.waitForURL(/\/photos\?at=/);
      expect(Math.abs((await app.timeline.scrollTop()) - scrollTopBefore)).toBeLessThan(5);
    });

    test('browser back keeps the scroll position after the viewed asset left', async ({
      page,
      data,
      api,
      logger,
      app,
    }) => {
      const assets = data.addTimeline({ years: 1 });
      const asset = assets[300];
      await page.goto(Route.photos({ at: asset.id }));
      const scrollTopBefore = await app.timeline.scrollTop();
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      data.deleteAssets([asset.id], true);
      api.emit('on_asset_delete', asset.id);

      await page.goBack();

      await page.waitForURL(/\/photos\?at=/);
      await expect
        .poll(async () => Math.abs((await app.timeline.currentScrollTop()) - scrollTopBefore))
        .toBeLessThan(5);
      expect(logger.error).toHaveBeenCalledWith(/404/);
    });

    test('photos link scrolls the timeline back to the top', async ({ page, data, app }) => {
      data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await app.timeline.grid.hover();
      await page.mouse.wheel(0, 3000);
      await app.timeline.scrollTop();

      await app.sidebar.photosLink.click();

      await expect.poll(app.timeline.currentScrollTop).toBe(0);
    });

    test('removes an asset trashed on another device', async ({ page, data, api, app }) => {
      const [asset, next] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await expect(app.timeline.thumbnail(asset)).toBeVisible();
      data.deleteAssets([asset.id]);

      api.emit('on_asset_trash', [asset.id]);

      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      await expect(app.timeline.thumbnail(next)).toBeVisible();
    });

    test('adds an asset uploaded on another device', async ({ page, data, api, app }) => {
      const [existing] = data.addTimeline({ years: 1 });
      const uploaded = factory.asset({ fileCreatedAt: existing.fileCreatedAt });
      await page.goto(Route.photos());
      await expect(app.timeline.thumbnail(existing)).toBeVisible();
      data.addAssets(uploaded);

      api.emit('on_upload_success', uploaded);

      await expect(app.timeline.thumbnail(uploaded)).toBeVisible();
    });

    test('next photo 15 times, go back lands on the viewed asset', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos({ at: assets[0].id }));
      await app.timeline.thumbnail(assets[0]).click();
      await app.viewer.waitForAsset(assets[0]);
      for (let index = 1; index <= 15; index++) {
        await app.viewer.nextButton.click();
        await app.viewer.waitForAsset(assets[index]);
      }

      await app.viewer.backButton.click();
      await page.waitForURL(/\/photos\?at=/);

      await expect(app.timeline.thumbnail(assets[15])).toBeInViewport();
      await app.timeline.expectAtBottom(assets[15]);
    });

    test('go back lands on the viewed asset below the memory lane', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 3 });
      data.addMemories(
        factory.memories(assets, [
          { year: 2025, assetCount: 3 },
          { year: 2024, assetCount: 3 },
        ]),
      );
      await page.goto(Route.photos({ at: assets[200].id }));
      await app.timeline.thumbnail(assets[200]).click();
      await app.viewer.waitForAsset(assets[200]);
      for (let index = 201; index <= 212; index++) {
        await app.viewer.nextButton.click();
        await app.viewer.waitForAsset(assets[index]);
      }

      await app.viewer.backButton.click();
      await page.waitForURL(/\/photos\?at=/);

      await expect(app.timeline.thumbnail(assets[212])).toBeInViewport({ ratio: 0.9 });
    });

    test('view in timeline from the viewer outlines the asset', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      const asset = assets[300];
      await page.goto(Route.photos({ at: asset.id }));
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);

      await app.viewer.viewInTimeline();
      await page.waitForURL(/\/photos\?at=/);

      await expect(app.timeline.thumbnail(asset).and(page.locator(':focus-visible'))).toBeFocused();
    });
  });

  test.describe('keyboard', () => {
    test('space scrolls the timeline right after load', async ({ page, data, app }) => {
      const [asset] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await expect(app.timeline.thumbnail(asset)).toBeVisible();

      await page.keyboard.press(' ');

      await expect.poll(app.timeline.currentScrollTop).toBeGreaterThan(0);
    });

    test('next/previous asset with arrow keys and tab', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await app.timeline.thumbnail(assets[0]).focus();

      for (let index = 1; index < 15; index++) {
        await page.keyboard.press('ArrowRight');
        await expect(app.timeline.thumbnail(assets[index])).toBeFocused();
      }
      for (let index = 15; index <= 20; index++) {
        await page.keyboard.press('ArrowRight');
        await expect(app.timeline.thumbnail(assets[index])).toBeFocused();
        await app.timeline.expectAtBottom(assets[index]);
      }
      for (let index = 19; index >= 15; index--) {
        await page.keyboard.press('ArrowLeft');
        await expect(app.timeline.thumbnail(assets[index])).toBeFocused();
      }
      for (let index = 14; index > 0; index--) {
        await page.keyboard.press('ArrowLeft');
        await expect(app.timeline.thumbnail(assets[index])).toBeFocused();
        await app.timeline.expectAtTop(assets[index]);
      }

      for (let index = 2; index <= 6; index++) {
        await page.keyboard.press('Tab');
        await expect(app.timeline.thumbnail(assets[index])).toBeFocused();
      }
      for (let index = 5; index >= 1; index--) {
        await page.keyboard.press('Shift+Tab');
        await expect(app.timeline.thumbnail(assets[index])).toBeFocused();
      }
    });

    test('next/previous day, month and year with d, m and y', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 8 });
      await page.goto(Route.photos());
      await app.timeline.grid.hover();

      let asset = assets[0];
      await page.keyboard.press('d');
      await expect(app.timeline.thumbnail(asset)).toBeFocused();

      for (const [unit, key] of [
        ['day', 'd'],
        ['month', 'm'],
        ['year', 'y'],
      ] as const) {
        for (let index = 0; index < 5; index++) {
          await page.keyboard.press(key);
          asset = adjacentAsset(assets, asset, 'next', unit)!;
          await expect(app.timeline.thumbnail(asset)).toBeFocused();
        }
        for (let index = 0; index < 5; index++) {
          await page.keyboard.press(`Shift+${key.toUpperCase()}`);
          asset = adjacentAsset(assets, asset, 'previous', unit)!;
          await expect(app.timeline.thumbnail(asset)).toBeFocused();
        }
      }
    });

    test('tab skips the checkbox of a selected thumbnail', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[1]);
      await page.keyboard.press('Tab');
      await expect(app.timeline.thumbnail(assets[2])).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(app.timeline.thumbnail(assets[1])).toBeFocused();
    });

    test('navigate to date with g', async ({ page, data, app }) => {
      data.addTimeline({ years: 3 });
      await page.goto(Route.photos());
      for (const asset of data.sampleAssets(3)) {
        await app.timeline.goToDate(asset);
        await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      }
    });
  });

  test.describe('selection', () => {
    test('select day, unselect day', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      const day = (asset: { fileCreatedAt: string }) => asset.fileCreatedAt.slice(0, 10);
      const asset = assets.find((candidate) => assets.filter((other) => day(other) === day(candidate)).length <= 4)!;
      const dayCount = assets.filter((other) => day(other) === day(asset)).length;
      await page.goto(Route.photos());

      await app.timeline.selectDay(asset);
      await expect(app.timeline.selected).toHaveCount(dayCount);
      await app.timeline.selectDay(asset);
      await expect(app.timeline.selected).toHaveCount(0);
    });

    test('selecting a day keeps timeline keyboard scrolling', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await app.timeline.selectDay(assets[0]);
      await expect(app.timeline.selected).not.toHaveCount(0);

      const scrollTop = await app.timeline.currentScrollTop();
      await page.keyboard.press(' ');
      await expect.poll(app.timeline.currentScrollTop).toBeGreaterThan(scrollTop);
    });

    test('select and unselect assets', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[1]);
      await expect(app.timeline.selected).toHaveCount(1);
      await app.timeline.thumbnail(assets[2]).click();
      await expect(app.timeline.selected).toHaveCount(2);

      await app.timeline.thumbnail(assets[2]).click();
      await expect(app.timeline.selected).toHaveCount(1);
      await app.timeline.thumbnail(assets[1]).click();
      await page.mouse.move(0, 0);
      await expect(app.timeline.selected).toHaveCount(0);
    });

    test('add to album shows the selection count title', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[0]);
      await app.timeline.selectionBar.addToAlbumButton.click();
      await expect(app.timeline.albumPicker.title).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(app.timeline.albumPicker.title).toHaveCount(0);

      await app.timeline.thumbnail(assets[1]).click();
      await expect(app.timeline.selected).toHaveCount(2);
      await app.timeline.selectionBar.addToAlbumButton.click();
      await expect(app.timeline.albumPicker.title).toBeVisible();
      await expect(app.timeline.albumPicker.selectAlbumsTitle).toHaveCount(0);
    });

    test('change date sends the chosen date in the chosen time zone', async ({ page, data, api, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[0]);
      await app.timeline.selectionBar.changeDate();
      await app.timeline.changeDate.dateInput.fill('2024-07-01T00:00');
      await app.timeline.changeDate.timezoneInput.fill('Europe/Berlin');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await app.timeline.changeDate.confirmButton.click();

      await expect(app.timeline.selected).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [assets[0].id], dateTimeOriginal: '2024-07-01T00:00:00.000+02:00' },
      });
    });

    test('change date by offset sends the offset in minutes', async ({ page, data, api, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[0]);
      await app.timeline.thumbnail(assets[1]).click();
      await app.timeline.selectionBar.changeDate();
      await app.timeline.changeDate.offsetSwitch.click();
      await app.timeline.changeDate.daysInput.fill('5');
      await app.timeline.changeDate.hoursInput.fill('4');
      await app.timeline.changeDate.minutesInput.fill('3');
      await app.timeline.changeDate.confirmButton.click();

      await expect(app.timeline.selected).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: expect.objectContaining({
          ids: [assets[0].id, assets[1].id],
          dateTimeRelative: 5 * 24 * 60 + 4 * 60 + 3,
        }),
      });
    });

    test('change date needs a time zone', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await app.timeline.select(assets[0]);
      await app.timeline.selectionBar.changeDate();

      await app.timeline.changeDate.clearTimezoneButton.click();

      await expect(app.timeline.changeDate.confirmButton).toBeDisabled();
    });

    test('change date by offset without a time zone keeps each zone', async ({ page, data, api, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await app.timeline.select(assets[0]);
      await app.timeline.selectionBar.changeDate();
      await app.timeline.changeDate.offsetSwitch.click();
      await app.timeline.changeDate.clearTimezoneButton.click();
      await app.timeline.changeDate.daysInput.fill('1');

      await app.timeline.changeDate.confirmButton.click();

      await expect(app.timeline.selected).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [assets[0].id], dateTimeRelative: 1440 } });
    });

    test('links a live photo', async ({ page, data, api, app }) => {
      const photo = factory.asset({ fileCreatedAt: '2025-06-01T12:00:00.000Z' });
      const video = factory.asset({ type: AssetTypeEnum.Video, fileCreatedAt: '2025-06-01T12:00:01.000Z' });
      data.addAssets([photo, video]);
      await page.goto(Route.photos());

      await app.timeline.select(photo);
      await app.timeline.thumbnail(video).click();
      await app.timeline.selectionBar.linkLivePhoto();

      await expect(app.timeline.thumbnail(video)).toHaveCount(0);
      await expect(app.timeline.thumbnail(photo)).toBeVisible();
      expect(api.updateAsset).toHaveBeenCalledWith({ params: { id: photo.id }, body: { livePhotoVideoId: video.id } });
    });

    test('unlinks a live photo', async ({ page, data, api, app }) => {
      const photo = factory.asset({ fileCreatedAt: '2025-06-01T12:00:00.000Z' });
      const video = factory.asset({ type: AssetTypeEnum.Video, fileCreatedAt: '2025-06-01T12:00:01.000Z' });
      data.addAssets([photo, video]);
      data.updateAsset(photo.id, { livePhotoVideoId: video.id });
      await page.goto(Route.photos());
      await expect(app.timeline.thumbnail(video)).toHaveCount(0);

      await app.timeline.select(photo);
      await app.timeline.selectionBar.unlinkLivePhoto();

      await expect(app.timeline.thumbnail(video)).toBeVisible();
      expect(api.updateAsset).toHaveBeenCalledWith({ params: { id: photo.id }, body: { livePhotoVideoId: null } });
    });

    test('moves assets to the locked folder', async ({ page, data, api, app }) => {
      const [asset, next] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(asset);
      await app.timeline.selectionBar.moveToLockedFolder();

      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      await expect(app.timeline.thumbnail(next)).toBeVisible();
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], visibility: AssetVisibility.Locked } });
    });

    test('changes the location of assets', async ({ page, data, api, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[0]);
      await app.timeline.thumbnail(assets[1]).click();
      await app.timeline.selectionBar.changeLocation();
      await app.timeline.changeLocation.latitudeInput.fill('48.8566');
      await app.timeline.changeLocation.longitudeInput.fill('2.3522');
      await app.timeline.changeLocation.confirmButton.click();

      await expect(app.timeline.selected).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [assets[0].id, assets[1].id], latitude: 48.8566, longitude: 2.3522 },
      });
    });

    test('changes the description of assets', async ({ page, data, api, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[0]);
      await app.timeline.thumbnail(assets[1]).click();
      await app.timeline.selectionBar.changeDescription();
      await app.timeline.changeDescription.input.fill('Summer trip');
      await app.timeline.changeDescription.saveButton.click();

      await expect(app.timeline.selected).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [assets[0].id, assets[1].id], description: 'Summer trip' },
      });
    });

    test('downloads a single selected asset', async ({ page, data, api, app }) => {
      const asset = factory.asset({ originalFileName: 'holiday.jpg' });
      data.addAssets(asset);
      await page.goto(Route.photos());

      await app.timeline.select(asset);
      const [download] = await Promise.all([page.waitForEvent('download'), app.timeline.selectionBar.download()]);

      expect(download.suggestedFilename()).toBe('holiday.jpg');
      await expect(app.timeline.selected).toHaveCount(0);
      expect(api.getAssetInfo).toHaveBeenCalledWith({ params: { id: asset.id } });
      expect(api.downloadAsset).toHaveBeenCalledWith({ params: expect.objectContaining({ id: asset.id }) });
    });

    test('a single download whose asset fails to load starts no download', async ({ page, data, api, logger, app }) => {
      const asset = factory.asset();
      data.addAssets(asset);
      api.on({ getAssetInfo: () => ({ networkError: true }) });
      await page.goto(Route.photos());
      await app.timeline.select(asset);

      await app.timeline.selectionBar.download();

      await expect.poll(() => logger.error.calls).toContainEqual(expect.stringMatching(/Failed to fetch/));
      await expect(app.timeline.selected).toHaveCount(0);
      expect(api.downloadAsset).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(/Failed to fetch/);
      expect(logger.error).toHaveBeenCalledWith(/ERR_FAILED/);
    });

    test('shift-click selects ranges', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(assets[0]);
      await page.keyboard.down('Shift');
      await app.timeline.thumbnail(assets[2]).hover();
      await expect(app.timeline.selectionCandidates).toHaveCount(3);
      await app.timeline.select(assets[2]);
      await page.keyboard.up('Shift');
      await expect(app.timeline.selected).toHaveCount(3);

      await page.keyboard.down('Shift');
      await app.timeline.thumbnail(assets[4]).click();
      await page.keyboard.up('Shift');
      await page.mouse.move(0, 0);
      await expect(app.timeline.selected).toHaveCount(5);
    });
  });

  test.describe('failed selection action', () => {
    for (const { action, operation, toast, act } of failedActions) {
      test(`${action} shows its error toast`, async ({ page, data, api, logger, app }) => {
        const assets = addLivePhotoCandidates(data);
        api.on({ [operation]: () => ({ networkError: true }) });
        await page.goto(Route.photos());

        await act(app, assets);

        await expect(app.text(toast)).toBeVisible();
        expect(api[operation]).toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(/Failed/);
      });
    }
  });

  test.describe('pinned day headers', () => {
    const dayTitle = (date: string) =>
      DateTime.fromISO(date, { zone: 'utc' }).toLocaleString(DateTime.DATE_MED_WITH_WEEKDAY, { locale: 'en-US' });

    const addDay = (data: MockData, date: string) => {
      data.addAssets(
        factory.many(30, (index) =>
          factory.asset({
            fileCreatedAt: `${date}T12:00:${String(index).padStart(2, '0')}.000Z`,
            width: 4000,
            height: 3000,
          }),
        ),
      );
    };

    const firstDayTitle = dayTitle('2025-03-04');

    const dayHeader = (page: Page) =>
      page.getByTestId('timeline-day-header').filter({ has: page.getByTitle(firstDayTitle) });

    const pinnedHeader = (page: Page, date: string) =>
      page.getByTestId('timeline-day-pinned-header').filter({ has: page.getByTitle(dayTitle(date)) });

    const scrollOffsetOf = async (timelineDay: Locator) => {
      const offset = await timelineDay.evaluate((element) => {
        const grid = document.querySelector<HTMLElement>('#asset-grid')!;
        return grid.scrollTop + element.getBoundingClientRect().top - grid.getBoundingClientRect().top;
      });
      const height = await timelineDay.evaluate((element) => element.getBoundingClientRect().height);
      return { offset, height };
    };

    const expectPinned = async (page: Page, date: string) => {
      const grid = page.locator('#asset-grid');
      const header = pinnedHeader(page, date);
      await expect(header).toBeVisible();
      await expect
        .poll(async () => {
          const gridBox = (await grid.boundingBox())!;
          const headerBox = (await header.boundingBox())!;
          return Math.abs(headerBox.y - gridBox.y);
        })
        .toBeLessThanOrEqual(1);
    };

    test('stays pinned while scrolling through a day, switching days, and scrolling back up', async ({
      page,
      data,
      app,
    }) => {
      addDay(data, '2025-03-04');
      addDay(data, '2025-03-03');
      addDay(data, '2025-03-02');
      await page.goto(Route.photos());
      await expect(dayHeader(page)).toBeVisible();

      const first = await scrollOffsetOf(dayHeader(page).locator('..'));
      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), first.offset + 500);
      await expectPinned(page, '2025-03-04');
      const header = pinnedHeader(page, '2025-03-04');
      await expect(header).toBeVisible();

      const headerBox = (await header.boundingBox())!;
      const scrollBeforeWheel = await app.timeline.currentScrollTop();
      await page.mouse.move(headerBox.x + headerBox.width / 2, headerBox.y + headerBox.height / 2);
      await page.mouse.wheel(0, 200);
      await expect.poll(app.timeline.currentScrollTop).toBeGreaterThan(scrollBeforeWheel);
      await expectPinned(page, '2025-03-04');

      const boundary = first.offset + first.height;
      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), boundary);
      await expectPinned(page, '2025-03-03');
      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), boundary + 10);
      await expectPinned(page, '2025-03-03');

      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), first.offset + first.height + 500);
      await expectPinned(page, '2025-03-03');

      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), first.offset + 500);
      await expectPinned(page, '2025-03-04');

      await app.timeline.grid.hover();
      await page.mouse.wheel(0, 400);
      await expectPinned(page, '2025-03-04');
    });

    test('upcoming row header pushes the pinned header up during the transition', async ({ page, data, app }) => {
      addDay(data, '2025-03-04');
      addDay(data, '2025-03-03');
      await page.goto(Route.photos());
      const first = await scrollOffsetOf(dayHeader(page).locator('..'));
      const boundary = first.offset + first.height;

      for (const offset of [-40, -20, -1]) {
        await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), boundary + offset);
        const previous = pinnedHeader(page, '2025-03-04');
        const upcoming = pinnedHeader(page, '2025-03-03');
        await expect(previous).toBeVisible();
        await expect(upcoming).toBeVisible();

        const gridBox = (await app.timeline.grid.boundingBox())!;
        await expect
          .poll(async () => {
            const previousBox = await previous.boundingBox();
            const upcomingBox = await upcoming.boundingBox();
            if (!previousBox || !upcomingBox) {
              return false;
            }
            return (
              Math.abs(previousBox.y - gridBox.y - (Math.abs(offset) - upcomingBox.height)) <= 1 &&
              Math.abs(upcomingBox.y - gridBox.y - Math.abs(offset)) <= 1
            );
          })
          .toBe(true);
        const upcomingBox = (await upcoming.boundingBox())!;
        const point = { x: upcomingBox.x + upcomingBox.width / 2, y: upcomingBox.y + upcomingBox.height / 2 };
        await expect
          .poll(() =>
            page.evaluate(
              ({ x, y, title }) =>
                document
                  .elementFromPoint(x, y)
                  ?.closest('[data-testid="timeline-day-pinned-header"]')
                  ?.textContent?.includes(title) ?? false,
              { ...point, title: dayTitle('2025-03-03') },
            ),
          )
          .toBe(true);
      }
    });

    test('keeps the select checkbox visible when the header reaches the top', async ({ page, data, app }) => {
      addDay(data, '2025-03-04');
      addDay(data, '2025-03-03');
      await page.goto(Route.photos());
      const first = await scrollOffsetOf(dayHeader(page).locator('..'));
      const boundary = first.offset + first.height;

      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), boundary - 10);
      const nextHeader = pinnedHeader(page, '2025-03-03');
      await expect(nextHeader).toBeVisible();
      await nextHeader.hover();
      const select = nextHeader.getByTestId('select-day');
      const selectWidth = async () => {
        const box = await select.boundingBox();
        return box?.width ?? 0;
      };
      await expect.poll(selectWidth).toBeGreaterThan(30);

      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), boundary);
      await expect.poll(selectWidth).toBeGreaterThan(30);
    });

    test('shows the select checkbox when hovering the day group', async ({ page, data, app }) => {
      addDay(data, '2025-03-04');
      await page.goto(Route.photos());
      const first = await scrollOffsetOf(dayHeader(page).locator('..'));
      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), first.offset + 500);
      const header = pinnedHeader(page, '2025-03-04');
      await expect(header).toBeVisible();

      const gridBox = (await app.timeline.grid.boundingBox())!;
      await page.mouse.move(gridBox.x + gridBox.width / 2, gridBox.y + gridBox.height / 2);
      const select = header.getByTestId('select-day');
      await expect
        .poll(async () => {
          const box = await select.boundingBox();
          return box?.width ?? 0;
        })
        .toBeGreaterThan(30);
    });

    test('pins multiple day headers in the same row', async ({ page, data, app }) => {
      data.addAssets(
        factory.many(2, (index) =>
          factory.asset({
            fileCreatedAt: `2025-03-0${4 - index}T12:00:00.000Z`,
            width: 4000,
            height: 3000,
          }),
        ),
      );
      await page.goto(Route.photos());
      const first = await scrollOffsetOf(dayHeader(page).locator('..'));
      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), first.offset + 100);

      await expectPinned(page, '2025-03-04');
      await expectPinned(page, '2025-03-03');
      const firstBox = (await pinnedHeader(page, '2025-03-04').boundingBox())!;
      const secondBox = (await pinnedHeader(page, '2025-03-03').boundingBox())!;
      expect(secondBox.x).toBeGreaterThanOrEqual(firstBox.x + firstBox.width);
    });

    test('pushes the pinned header across month boundaries and scrubber jumps', async ({ page, data, app }) => {
      addDay(data, '2025-03-04');
      addDay(data, '2025-02-15');
      addDay(data, '2025-01-10');
      await page.goto(Route.photos());
      await expectPinned(page, '2025-03-04');

      const march = await scrollOffsetOf(dayHeader(page).locator('..'));
      const boundary = march.offset + march.height;
      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), boundary - 10);
      const upcoming = pinnedHeader(page, '2025-02-15');
      await expect(upcoming).toBeVisible();
      const gridBox = (await app.timeline.grid.boundingBox())!;
      await expect.poll(async () => (await upcoming.boundingBox())!.y - gridBox.y).toBeCloseTo(10, 0);

      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), boundary + 300);
      await expectPinned(page, '2025-02-15');

      await app.timeline.scrubber('2025-1').click({ force: true });
      await expectPinned(page, '2025-01-10');

      await app.timeline.scrubber('2025-2').click({ force: true });
      await expectPinned(page, '2025-02-15');

      await app.timeline.scrubber('2025-3').click({ force: true });
      await expectPinned(page, '2025-03-04');
    });

    test('scrubber hover label stays above the pinned header', async ({ page, data, app }) => {
      addDay(data, '2025-03-04');
      await page.goto(Route.photos());
      const first = await scrollOffsetOf(dayHeader(page).locator('..'));
      await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), first.offset + 500);
      const header = pinnedHeader(page, '2025-03-04');
      await expect(header).toBeVisible();

      const segment = app.timeline.scrubber('2025-3');
      await expect(segment).toBeVisible();
      await segment.hover({ position: { x: 10, y: 5 } });
      const label = page.locator('#time-label');
      await expect(label).toBeVisible();

      const headerBox = (await header.boundingBox())!;
      const labelBox = (await label.boundingBox())!;
      const left = Math.max(headerBox.x, labelBox.x);
      const right = Math.min(headerBox.x + headerBox.width, labelBox.x + labelBox.width);
      const top = Math.max(headerBox.y, labelBox.y);
      const bottom = Math.min(headerBox.y + headerBox.height, labelBox.y + labelBox.height);
      expect(right).toBeGreaterThan(left);
      expect(bottom).toBeGreaterThan(top);

      await label.evaluate((element) => ((element as HTMLElement).style.pointerEvents = 'auto'));
      const labelOnTop = await page.evaluate(
        ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('#time-label')),
        { x: (left + right) / 2, y: (top + bottom) / 2 },
      );
      expect(labelOnTop).toBe(true);
    });

    test('tapping the date title reveals the day select checkbox on touch devices', async ({ page, data, app }) => {
      await page.addInitScript(() => {
        if (new URLSearchParams(location.search).get('touch') !== '1') {
          return;
        }
        const original = matchMedia.bind(globalThis);
        Object.defineProperty(globalThis, 'matchMedia', {
          configurable: true,
          value: (query: string) => {
            const list = original(query);
            if (!query.includes('pointer:coarse') && !query.includes('pointer: coarse')) {
              return list;
            }
            return new Proxy(list, {
              get(target, property) {
                if (property === 'matches') {
                  return true;
                }
                const value = Reflect.get(target, property);
                return typeof value === 'function' ? value.bind(target) : value;
              },
            });
          },
        });
      });
      data.addAssets(
        factory.many(2, (index) =>
          factory.asset({
            fileCreatedAt: `2025-03-04T12:00:0${index}.000Z`,
            width: 4000,
            height: 3000,
          }),
        ),
      );
      await page.goto(`${Route.photos()}?touch=1`);

      const header = page.getByTestId('timeline-day-pinned-header');
      await expect(header).toBeVisible();
      const select = header.getByTestId('select-day');
      const selectWidth = async () => {
        const box = await select.boundingBox();
        return box?.width ?? 0;
      };
      await expect.poll(selectWidth).toBe(0);

      const title = header.getByTestId('timeline-day-header-title');
      await title.click();
      await expect.poll(selectWidth).toBeGreaterThan(30);

      await title.click();
      await expect.poll(selectWidth).toBe(0);

      await title.click();
      await expect.poll(selectWidth).toBeGreaterThan(30);

      await select.click();
      await expect(app.timeline.selected).toHaveCount(2);
    });

    test('stays pinned on a mobile viewport', async ({ page, data, app }) => {
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 844 });
      try {
        addDay(data, '2025-03-04');
        addDay(data, '2025-03-03');
        await page.goto(Route.photos());
        await expect(dayHeader(page)).toBeVisible();

        const first = await scrollOffsetOf(dayHeader(page).locator('..'));
        await app.timeline.grid.evaluate((element, top) => element.scrollTo({ top }), first.offset + 500);
        await expectPinned(page, '2025-03-04');

        await app.timeline.grid.evaluate(
          (element, top) => element.scrollTo({ top }),
          first.offset + first.height + 300,
        );
        await expectPinned(page, '2025-03-03');
      } finally {
        await page.setViewportSize(viewport);
      }
    });
  });

  test.describe('scroll', () => {
    test('click scrubber segments across the timeline', async ({ page, data, app }) => {
      test.slow();
      data.addTimeline();
      await page.goto(Route.photos());

      for (const asset of data.sampleAssets(10)) {
        const month = yearMonthOf(asset);
        const nearby = new Set(adjacentYearMonths(month));
        const renderedNearby = async () => {
          const rendered = await app.timeline.renderedMonths();
          return rendered.some((yearMonth) => nearby.has(yearMonth));
        };
        await app.timeline.scrubber(month).click({ force: true });
        await expect.poll(renderedNearby).toBe(true);
      }
    });

    test('drag scrubber to the bottom and back to the top', async ({ page, data, app }) => {
      const assets = data.addTimeline();
      const yearMonths = yearMonthsOf(assets);
      await page.goto(Route.photos({ at: assets[0].id }));

      const first = (await app.timeline.scrubber(yearMonths[0]).boundingBox())!;
      await app.timeline.scrubber(yearMonths[0]).hover();
      await page.mouse.move(first.x + first.width / 2, first.y);
      await page.mouse.down();
      await page.mouse.move(first.x + first.width / 2, page.viewportSize()!.height - 10, { steps: 20 });
      await page.mouse.up();
      await expect.poll(() => app.timeline.renderedMonths()).toContain(yearMonths.at(-1));

      const last = (await app.timeline.scrubber(yearMonths.at(-1)!).boundingBox())!;
      await app.timeline.scrubber(yearMonths[0]).hover();
      await page.mouse.move(last.x + last.width / 2, last.y);
      await page.mouse.down();
      await page.mouse.move(last.x + last.width / 2, first.y, { steps: 20 });
      await page.mouse.up();
      await expect(app.timeline.thumbnail(assets[0])).toBeInViewport();
    });

    test('bucket requests are cancelled when scrolling away', async ({ page, data, api, app }) => {
      const assets = data.addTimeline({ years: 2 });
      const yearMonths = yearMonthsOf(assets);
      await page.goto(Route.photos());

      api.on({
        getTimeBucket: async ({ params }) => {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          return { json: data.timeBucket(params.timeBucket) };
        },
      });
      const failed: string[] = [];
      page.on('requestfailed', (request) => {
        failed.push(request.url());
      });

      await app.timeline.scrubber(yearMonths[12]).click({ force: true });
      await app.timeline.scrubber(yearMonths.at(-1)!).click({ force: true });

      const [year, month] = yearMonths[12].split('-', 2);
      await expect
        .poll(() => failed)
        .toEqual(expect.arrayContaining([expect.stringContaining(`${year}-${month.padStart(2, '0')}`)]));
    });
  });

  test.describe('/albums', () => {
    test('open album and deep link to its last photo', async ({ page, data, app }) => {
      data.addTimeline({ years: 2 });
      const members = data.sampleAssets(20);
      const last = members.at(-1)!;
      const album = factory.album();
      data.addAlbums(album).addToAlbum(album.id, members);

      await page.goto(Route.viewAlbum({ id: album.id }));
      await expect(app.timeline.thumbnail(members[0])).toBeInViewport();

      await page.goto(`${Route.viewAlbum({ id: album.id })}?at=${last.id}`);
      await expect(app.timeline.thumbnail(last)).toBeInViewport();
      await app.timeline.expectAtBottom(last);
    });

    test('add photos pre-selects existing album assets', async ({ page, data, app }) => {
      data.addTimeline({ years: 2 });
      const [asset] = data.sampleAssets(20);
      const album = factory.album();
      data.addAlbums(album).addToAlbum(album.id, data.sampleAssets(20));
      await page.goto(Route.viewAlbum({ id: album.id }));

      await app.timeline.addPhotosButton.click();
      await app.timeline.goToDate(asset);

      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      await expect(app.timeline.disabledSelection(asset)).toBeVisible();
    });
  });

  test.describe('thumbnail', () => {
    test('broken image shows the thumbhash and the error message', async ({ page, data, logger, app }) => {
      const [asset] = data.addTimeline({ years: 1 });
      data.markBroken(asset);
      await page.goto(Route.photos());

      await expect(app.timeline.brokenImage(asset)).toBeVisible();
      await expect(app.timeline.thumbhash(asset)).toBeVisible();
      expect(logger.error).toHaveBeenCalledWith(/404/);
    });
  });

  test.describe('/trash', () => {
    test('trash from /photos, restore from /trash', async ({ page, data, api, app }) => {
      const [asset, next] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      const position = await app.timeline.position(asset);
      expect(await app.timeline.position(next)).not.toEqual(position);

      await app.timeline.select(asset);
      await app.timeline.selectionBar.trash();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      await expect.poll(() => app.timeline.position(next)).toEqual(position);
      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { force: false, ids: [asset.id] } });

      await app.sidebar.trashLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      await app.timeline.select(asset);
      await app.timeline.selectionBar.restoreButton.click();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.restoreAssets).toHaveBeenCalledWith({ body: { ids: [asset.id] } });

      await app.sidebar.photosLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
    });

    test('the delete key trashes the selection', async ({ page, data, api, app }) => {
      const [asset, other] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await app.timeline.select(asset);

      await page.keyboard.press('Delete');

      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      await expect(app.timeline.thumbnail(other)).toBeVisible();
      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { force: false, ids: [asset.id] } });
    });

    for (const { name, run } of [
      {
        name: 'the delete button',
        run: (_: Page, app: App) => app.timeline.selectionBar.permanentlyDelete(),
      },
      { name: 'the delete key', run: (page: Page) => page.keyboard.press('Delete') },
    ]) {
      test(`with trash disabled ${name} permanently deletes after confirmation`, async ({ page, data, api, app }) => {
        data.userConfig.trash.enabled = false;
        const [asset, other] = data.addTimeline({ years: 1 });
        await page.goto(Route.photos());
        await app.timeline.select(asset);

        await run(page, app);
        await app.dialogButton('delete').click();

        await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
        await expect(app.timeline.thumbnail(other)).toBeVisible();
        expect(api.deleteAssets).toHaveBeenCalledWith({ body: { force: true, ids: [asset.id] } });
      });
    }

    test('trash from album, restore from /trash', async ({ page, data, api, app }) => {
      data.addTimeline({ years: 2 });
      const [asset] = data.sampleAssets(20);
      const album = factory.album();
      data.addAlbums(album).addToAlbum(album.id, data.sampleAssets(20));
      await page.goto(Route.viewAlbum({ id: album.id }));

      await app.timeline.select(asset);
      await app.timeline.selectionBar.trash();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { force: false, ids: [asset.id] } });

      await app.timeline.selectionBar.closeButton.click();
      await app.sidebar.trashLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      await app.timeline.select(asset);
      await app.timeline.selectionBar.restoreButton.click();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.restoreAssets).toHaveBeenCalledWith({ body: { ids: [asset.id] } });

      await page.goto(Route.viewAlbum({ id: album.id }));
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
    });
  });

  test.describe('/archive', () => {
    test('archive from /photos, unarchive from /archive', async ({ page, data, api, app }) => {
      const [asset] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(asset);
      await app.timeline.selectionBar.archive();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [asset.id], visibility: AssetVisibility.Archive },
      });

      await app.sidebar.archiveLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      await app.timeline.select(asset);
      await app.timeline.selectionBar.unarchiveButton.click();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [asset.id], visibility: AssetVisibility.Timeline },
      });

      await app.sidebar.photosLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
    });

    test('undoes an archive from the toast', async ({ page, data, api, app }) => {
      const [asset] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(asset);
      await app.timeline.selectionBar.archive();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      await app.undoButton.click();

      await expect(app.timeline.thumbnail(asset)).toBeVisible();
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], visibility: AssetVisibility.Archive } });
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [asset.id], visibility: AssetVisibility.Timeline },
      });
    });

    test('favorite and unfavorite from /archive', async ({ page, data, api, app }) => {
      const [asset] = data.addTimeline({ years: 1 });
      data.updateAssets({ ids: [asset.id], visibility: AssetVisibility.Archive });
      await page.goto(Route.archive());

      await app.timeline.select(asset);
      await app.timeline.selectionBar.favoriteButton.click();
      await expect(app.timeline.favoriteIcon(asset)).toHaveCount(1);
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: true } });

      await app.timeline.select(asset);
      await app.timeline.selectionBar.unfavoriteButton.click();
      await expect(app.timeline.favoriteIcon(asset)).toHaveCount(0);
      await expect(app.timeline.thumbnail(asset)).toHaveCount(1);
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: false } });
    });

    test('archive from album, unarchive from /archive', async ({ page, data, api, app }) => {
      data.addTimeline({ years: 2 });
      const [asset] = data.sampleAssets(20);
      const album = factory.album();
      data.addAlbums(album).addToAlbum(album.id, data.sampleAssets(20));
      await page.goto(Route.viewAlbum({ id: album.id }));

      await app.timeline.select(asset);
      await app.timeline.selectionBar.archive();
      await expect(app.timeline.archiveIcon(asset)).toHaveCount(1);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [asset.id], visibility: AssetVisibility.Archive },
      });

      await app.timeline.selectionBar.closeButton.click();
      await app.sidebar.archiveLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      await app.timeline.select(asset);
      await app.timeline.selectionBar.unarchiveButton.click();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [asset.id], visibility: AssetVisibility.Timeline },
      });

      await page.goto(Route.viewAlbum({ id: album.id }));
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
    });
  });

  test.describe('/locked', () => {
    test('moves assets off the locked folder', async ({ page, data, api, app }) => {
      const [asset, other] = data.addTimeline({ years: 1 });
      data.updateAssets({ ids: [asset.id, other.id], visibility: AssetVisibility.Locked });
      data.setAuthStatus({ pinCode: true, isElevated: true });
      await page.goto(Route.locked());

      await app.timeline.select(asset);
      await app.timeline.selectionBar.moveOffLockedFolder();

      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      await expect(app.timeline.thumbnail(other)).toBeVisible();
      expect(api.updateAssets).toHaveBeenCalledWith({
        body: { ids: [asset.id], visibility: AssetVisibility.Timeline },
      });
    });
  });

  test.describe('/favorites', () => {
    test('favorite from /photos, unfavorite from /favorites', async ({ page, data, api, app }) => {
      const [asset] = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());

      await app.timeline.select(asset);
      await app.timeline.selectionBar.favoriteButton.click();
      await expect(app.timeline.favoriteIcon(asset)).toHaveCount(1);
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: true } });

      await app.sidebar.favoritesLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      await app.timeline.select(asset);
      await app.timeline.selectionBar.unfavoriteButton.click();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: false } });

      await app.sidebar.photosLink.click();
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
    });

    test('favorite from album, unfavorite from /favorites', async ({ page, data, api, app }) => {
      data.addTimeline({ years: 2 });
      const [asset] = data.sampleAssets(20);
      const album = factory.album();
      data.addAlbums(album).addToAlbum(album.id, data.sampleAssets(20));
      await page.goto(Route.viewAlbum({ id: album.id }));

      await app.timeline.select(asset);
      await app.timeline.selectionBar.favoriteButton.click();
      await expect(app.timeline.favoriteIcon(asset)).toHaveCount(1);
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: true } });

      await app.timeline.selectionBar.closeButton.click();
      await app.sidebar.favoritesLink.click();
      await app.timeline.goToDate(asset);
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
      await app.timeline.select(asset);
      await app.timeline.selectionBar.unfavoriteButton.click();
      await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
      expect(api.updateAssets).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: false } });

      await page.goto(Route.viewAlbum({ id: album.id }));
      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
    });
  });
});
