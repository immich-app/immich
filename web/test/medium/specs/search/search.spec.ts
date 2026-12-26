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

const arrivals = [
  {
    name: 'opened directly',
    expected: Route.explore(),
    arrive: ({ page }: Arrival) => page.goto(Route.search({ query: 'beach' })),
  },
  {
    name: 'opened after logging in',
    expected: Route.explore(),
    arrive: async ({ page, context, data, api, app }: Arrival) => {
      await context.clearCookies();
      await page.goto(Route.search({ query: 'beach' }));
      await app.login.signIn({ email: data.user.email, password: 'password' });
      expect(api.login).toHaveBeenCalledWith({ body: { email: data.user.email, password: 'password' } });
    },
  },
  {
    name: 'searched from the timeline',
    expected: Route.photos(),
    arrive: async ({ page, app }: Arrival) => {
      await page.goto(Route.photos());
      await app.navbar.searchInput.fill('beach');
      await app.navbar.searchInput.press('Enter');
    },
  },
  {
    name: 'opened from a person',
    expected: Route.photos(),
    arrive: (arrival: Arrival) => {
      const alice = factory.person({ name: 'Alice' });
      const asset = factory.personAsset(alice);
      arrival.data.addAssets(asset).addPeople(alice);
      return searchFromViewer(arrival, `${Route.viewPerson(alice)}/photos/${asset.id}`);
    },
  },
  {
    name: 'opened from an album',
    expected: Route.explore(),
    arrive: (arrival: Arrival) => {
      const album = factory.album();
      const asset = factory.asset();
      arrival.data.addAssets(asset).addAlbums(album).addToAlbum(album.id, [asset]);
      return searchFromViewer(arrival, Route.viewAlbumAsset({ albumId: album.id, assetId: asset.id }));
    },
  },
];

for (const { name, expected, arrive } of arrivals) {
  test(`back arrow when ${name} goes to ${expected}`, async ({ page, context, data, api, app }) => {
    await arrive({ page, context, data, api, app });
    await expect(page).toHaveURL(/\/search\?/);

    await app.search.backButton.click();

    await expect(page).toHaveURL(expected);
  });
}

test('mobile search field contains the back arrow', async ({ page, app }) => {
  const defaultViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(Route.search({ query: 'beach' }));

  await expect(app.navbar.searchInput).toHaveValue('beach');
  await app.search.mobileBackButton.click();

  await expect(page).toHaveURL(Route.explore());
  await page.setViewportSize(defaultViewport);
});
