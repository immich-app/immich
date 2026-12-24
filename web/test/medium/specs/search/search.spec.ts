import { Route } from '#lib/route.ts';
import type { MockData } from '#test/common/data.ts';
import { factory } from '#test/common/factories.ts';
import type { App } from '#test/medium/app.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import type { Mock } from '#test/medium/mocks/mock.ts';
import type { BrowserContext, Page } from '@playwright/test';

type Arrival = { page: Page; context: BrowserContext; data: MockData; api: Mock['api']; app: App };

const lensModel = 'RF24-70mm F2.8 L IS USM';

const searchFromViewer = async ({ page, app }: Arrival, url: string) => {
  await page.goto(url);
  await app.viewer.openDetailPanel();
  await app.viewer.searchLink(lensModel).click();
};

type Seed = Record<'person' | 'album' | 'asset', { id: string }>;

const arrivals = [
  {
    name: 'opened directly',
    target: 'explore',
    expected: () => Route.explore(),
    arrive: ({ page }: Arrival) => page.goto(Route.search({ query: 'beach' })),
  },
  {
    name: 'opened after logging in',
    target: 'explore',
    expected: () => Route.explore(),
    arrive: async ({ page, context, data, api, app }: Arrival) => {
      await context.clearCookies();
      await page.goto(Route.search({ query: 'beach' }));
      await app.login.signIn({ email: data.user.email, password: 'password' });
      expect(api.login).toHaveBeenCalledWith({ body: { email: data.user.email, password: 'password' } });
    },
  },
  {
    name: 'searched from the timeline',
    target: 'the timeline',
    expected: () => Route.photos(),
    arrive: async ({ page, app }: Arrival) => {
      await page.goto(Route.photos());
      await app.navbar.searchInput.fill('beach');
      await app.navbar.searchInput.press('Enter');
    },
  },
  {
    name: 'opened from a person',
    target: 'the photo of the person',
    showsPhoto: true,
    expected: ({ person, asset }: Seed) => `${Route.viewPerson(person)}/photos/${asset.id}`,
    arrive: (arrival: Arrival, { person, asset }: Seed) =>
      searchFromViewer(arrival, `${Route.viewPerson(person)}/photos/${asset.id}`),
  },
  {
    name: 'opened from an album',
    target: 'the photo in the album',
    showsPhoto: true,
    expected: ({ album, asset }: Seed) => Route.viewAlbumAsset({ albumId: album.id, assetId: asset.id }),
    arrive: (arrival: Arrival, { album, asset }: Seed) =>
      searchFromViewer(arrival, Route.viewAlbumAsset({ albumId: album.id, assetId: asset.id })),
  },
  {
    name: 'opened from similar photos in a folder',
    target: 'the photo in the folder',
    showsPhoto: true,
    expected: ({ asset }: Seed) => `/folders/photos/${asset.id}?path=%2Flibrary%2Ftrip`,
    arrive: async ({ page, data, app }: Arrival, { asset }: Seed) => {
      data.userConfig.machineLearning.enabled = true;
      await page.goto(Route.folders({ path: '/library/trip' }));
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      await app.viewer.viewSimilar();
    },
  },
];

for (const { name, target, showsPhoto = false, expected, arrive } of arrivals) {
  test(`back arrow when ${name} goes to ${target}`, async ({ page, context, data, api, app }) => {
    const person = factory.person({ name: 'Alice' });
    const asset = factory.personAsset(person, { originalPath: '/library/trip/beach.jpg' });
    const album = factory.album();
    data.addAssets(asset).addPeople(person).addAlbums(album).addToAlbum(album.id, [asset]);
    await arrive({ page, context, data, api, app }, { person, album, asset });
    await expect(page).toHaveURL(/\/search\?/);

    await app.search.backButton.click();

    await expect(page).toHaveURL(expected({ person, album, asset }));
    await expect(app.viewer.root).toHaveCount(showsPhoto ? 1 : 0);
    await expect(app.viewer.media(asset)).toBeVisible({ visible: showsPhoto });
  });
}
