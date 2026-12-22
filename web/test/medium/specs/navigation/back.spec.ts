import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import type { App } from '#test/medium/app.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import { PartnerDirection, type AssetResponseDto } from '@immich/sdk';
import type { Locator, Page } from '@playwright/test';

type Stop = { button: Locator; url: string | RegExp; asset?: AssetResponseDto };

const methods = [
  { name: 'the back button', goBack: (_: Page, button: Locator) => button.click() },
  { name: 'the browser', goBack: (page: Page, _: Locator) => page.goBack() },
];

const personAssetUrl = (person: { id: string }, asset: { id: string }) =>
  `${Route.viewPerson(person)}/photos/${asset.id}`;

const openAlbumFromViewer = async (app: App, album: { id: string }) => {
  await app.viewer.openDetailPanel();
  await app.viewer.albumLink(album).click();
  await expect(app.viewer.root).toHaveCount(0);
};

const openPersonFromViewer = async (app: App, name: string) => {
  await app.viewer.openDetailPanel();
  await app.viewer.personThumbnail(name).click();
  await expect(app.person.editNameButton).toBeVisible();
};

const viewUpTo = async (page: Page, app: App, [first, ...rest]: AssetResponseDto[]) => {
  await app.timeline.thumbnail(first).click();
  await app.viewer.waitForAsset(first);
  for (const asset of rest) {
    await page.keyboard.press('ArrowRight');
    await app.viewer.waitForAsset(asset);
  }
};

for (const { name, goBack } of methods) {
  test.describe(`going back with ${name}`, () => {
    const unwind = async (page: Page, app: App, stops: Stop[]) => {
      for (const { button, url, asset } of stops) {
        await goBack(page, button);
        await expect(page).toHaveURL(url);
        if (asset) {
          await app.viewer.waitForAsset(asset);
        } else {
          await expect(app.viewer.root).toHaveCount(0);
        }
      }
    };

    test('unwinds from a photo to a person and one of their photos', async ({ page, data, app }) => {
      const alice = factory.person({ name: 'Alice' });
      const [first, second] = [factory.personAsset(alice), factory.personAsset(alice)];
      data
        .addAssets([first, second])
        .addPeople(alice)
        .addFaces(first.id, factory.face({ person: alice }));
      await page.goto(Route.photos());
      await app.timeline.thumbnail(first).click();
      await app.viewer.waitForAsset(first);
      await openPersonFromViewer(app, 'Alice');
      await app.timeline.thumbnail(second).click();
      await app.viewer.waitForAsset(second);

      await unwind(page, app, [
        { button: app.viewer.backButton, url: Route.viewPerson(alice) },
        { button: app.person.backButton, url: Route.viewAsset(first), asset: first },
        { button: app.viewer.backButton, url: Route.photos() },
      ]);
    });

    test('unwinds from an album to a photo and its album', async ({ page, data, app }) => {
      const asset = factory.asset();
      const album = factory.album();
      data.addAssets(asset).addAlbums(album).addToAlbum(album.id, [asset]);
      await page.goto(Route.albums());
      await app.albums.card(album).click();
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      await openAlbumFromViewer(app, album);

      await unwind(page, app, [
        {
          button: app.album.backButton,
          url: Route.viewAlbumAsset({ albumId: album.id, assetId: asset.id }),
          asset,
        },
        { button: app.viewer.backButton, url: Route.viewAlbum(album) },
        { button: app.album.backButton, url: Route.albums() },
      ]);
    });

    test('unwinds from a timeline photo to its album', async ({ page, data, app }) => {
      const asset = factory.asset();
      const album = factory.album();
      data.addAssets(asset).addAlbums(album).addToAlbum(album.id, [asset]);
      await page.goto(Route.photos());
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      await openAlbumFromViewer(app, album);

      await unwind(page, app, [
        { button: app.album.backButton, url: Route.viewAsset(asset), asset },
        { button: app.viewer.backButton, url: Route.photos() },
      ]);
    });

    test('unwinds from one person to another through a shared photo', async ({ page, data, app }) => {
      const [alice, bob] = [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })];
      const shared = factory.asset({ people: [alice, bob] });
      data
        .addAssets(shared)
        .addPeople([alice, bob])
        .addFaces(shared.id, [factory.face({ person: alice }), factory.face({ person: bob })]);
      await page.goto(Route.people());
      await app.people.thumbnail('Alice').click();
      await app.timeline.thumbnail(shared).click();
      await app.viewer.waitForAsset(shared);
      await openPersonFromViewer(app, 'Bob');

      await unwind(page, app, [
        { button: app.person.backButton, url: personAssetUrl(alice, shared), asset: shared },
        { button: app.viewer.backButton, url: Route.viewPerson(alice) },
        { button: app.person.backButton, url: Route.people() },
      ]);
    });

    test('unwinds from search results to the album of a photo', async ({ page, data, app }) => {
      const asset = factory.asset();
      const album = factory.album();
      data.addAssets(asset).addAlbums(album).addToAlbum(album.id, [asset]);
      await page.goto(Route.photos());
      await app.navbar.searchInput.fill('beach');
      await app.navbar.searchInput.press('Enter');
      await expect(page).toHaveURL(/\/search\?/);
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      await openAlbumFromViewer(app, album);

      await unwind(page, app, [
        { button: app.album.backButton, url: new RegExp(String.raw`/search/photos/${asset.id}\?`), asset },
        { button: app.viewer.backButton, url: /\/search\?/ },
        { button: app.search.backButton, url: Route.photos() },
      ]);
    });

    test('leaves the viewer in one step after moving through photos', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      await page.goto(Route.photos());
      await viewUpTo(page, app, assets.slice(0, 41));

      await unwind(page, app, [{ button: app.viewer.backButton, url: Route.photos() }]);

      await expect(app.timeline.thumbnail(assets[40])).toBeInViewport();
    });

    test('returns to a stacked photo in an album without the rest of its stack', async ({ page, data, app }) => {
      const assets = data.addTimeline({ years: 1 });
      const album = factory.album();
      data
        .addAlbums(album)
        .addToAlbum(album.id, assets)
        .addStacks(factory.stack({ assets: [factory.asset(), assets[40]] }));
      await page.goto(Route.viewAlbum(album));
      await viewUpTo(page, app, assets.slice(0, 41));

      await unwind(page, app, [{ button: app.viewer.backButton, url: Route.viewAlbum(album) }]);

      await expect(app.timeline.thumbnail(assets[40])).toBeInViewport();
    });

    test('returns to the photo in the search results', async ({ page, data, app }) => {
      data.addTimeline({ years: 1 });
      const asset = data.timelineAssets()[10];
      await page.goto(Route.search({ query: 'beach' }));
      await app.timeline.thumbnail(asset).scrollIntoViewIfNeeded();
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);

      await goBack(page, app.viewer.backButton);

      await expect(app.viewer.root).toHaveCount(0);
      await expect(app.timeline.thumbnail(asset)).toBeInViewport({ ratio: 1 });
    });

    test('leaves the viewer after a reload', async ({ page, data, app }) => {
      const asset = factory.asset();
      const album = factory.album();
      data.addAssets(asset).addAlbums(album).addToAlbum(album.id, [asset]);
      await page.goto(Route.viewAlbum(album));
      await app.timeline.thumbnail(asset).click();
      await app.viewer.waitForAsset(asset);
      await page.reload();
      await app.viewer.waitForAsset(asset);

      await unwind(page, app, [{ button: app.viewer.backButton, url: Route.viewAlbum(album) }]);

      await expect(app.timeline.thumbnail(asset)).toBeInViewport();
    });
  });
}

test('pressing back twice while the photo loads goes back once', async ({ page, data, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const asset = factory.personAsset(alice);
  data
    .addAssets(asset)
    .addPeople(alice)
    .addFaces(asset.id, factory.face({ person: alice }));
  await page.goto(Route.photos());
  await app.timeline.thumbnail(asset).click();
  await app.viewer.waitForAsset(asset);
  await openPersonFromViewer(app, 'Alice');
  await page.reload();
  const { promise: loaded, resolve: load } = Promise.withResolvers<void>();
  api.on({
    getAssetInfo: async () => {
      await loaded;
      return { json: asset };
    },
  });

  await app.person.backButton.click();
  await expect(page).toHaveURL(Route.viewAsset(asset));
  await app.person.backButton.click();
  load();

  await app.viewer.waitForAsset(asset);
  await expect(page).toHaveURL(Route.viewAsset(asset));
});

test('an album opened from sharing goes back to sharing', async ({ page, data, app }) => {
  const album = factory.album({ shared: true });
  data.addAlbums(album);
  await page.goto(Route.sharing());
  await app.albums.card(album).click();
  await expect(page).toHaveURL(Route.viewAlbum(album));

  await app.album.backButton.click();

  await expect(page).toHaveURL(Route.sharing());
});

test('a partner goes back to sharing', async ({ page, data, app }) => {
  const partner = factory.partner();
  data.addUsers(partner).addPartners(PartnerDirection.SharedWith, partner);
  await page.goto(Route.sharing());
  await app.partners.link(partner).click();
  await expect(page).toHaveURL(Route.viewPartner(partner));

  await app.partners.backButton.click();
  await expect(page).toHaveURL(Route.sharing());
  await page.goForward();

  await expect(page).toHaveURL(Route.viewPartner(partner));
});

const deepLinks = [
  {
    name: 'a photo',
    url: ({ asset }: Seed) => Route.viewAsset(asset),
    parents: ({ asset }: Seed, app: App) => [{ button: app.viewer.backButton, url: Route.photos({ at: asset.id }) }],
  },
  {
    name: 'an album',
    url: ({ album }: Seed) => Route.viewAlbum(album),
    parents: (_: Seed, app: App) => [{ button: app.album.backButton, url: Route.albums() }],
  },
  {
    name: 'an album photo',
    url: ({ album, asset }: Seed) => Route.viewAlbumAsset({ albumId: album.id, assetId: asset.id }),
    parents: ({ album, asset }: Seed, app: App) => [
      { button: app.viewer.backButton, url: `${Route.viewAlbum(album)}?at=${asset.id}` },
      { button: app.album.backButton, url: Route.albums() },
    ],
  },
  {
    name: 'a person',
    url: ({ person }: Seed) => Route.viewPerson(person),
    parents: (_: Seed, app: App) => [{ button: app.person.backButton, url: Route.explore() }],
  },
  {
    name: 'a partner',
    url: ({ partner }: Seed) => Route.viewPartner(partner),
    parents: (_: Seed, app: App) => [{ button: app.partners.backButton, url: Route.sharing() }],
  },
];

type Seed = Record<'asset' | 'album' | 'person' | 'partner', { id: string }>;

for (const { name, url, parents } of deepLinks) {
  test(`${name} opened directly is replaced by its parent`, async ({ page, data, app }) => {
    const asset = factory.asset();
    const album = factory.album();
    const person = factory.person({ name: 'Alice' });
    const partner = factory.partner();
    data.addAssets(asset).addAlbums(album).addToAlbum(album.id, [asset]).addPeople(person);
    data.addUsers(partner).addPartners(PartnerDirection.SharedWith, partner);
    const seed = { asset, album, person, partner };
    await page.goto(url(seed));

    for (const { button, url } of parents(seed, app)) {
      await button.click();
      await expect(page).toHaveURL(url);
    }

    await page.goBack();
    await expect(page).toHaveURL('about:blank');
  });
}

const modals = [
  {
    name: 'editing a shared link',
    parent: () => Route.sharedLinks(),
    modal: ({ sharedLink }: ModalSeed) => Route.editSharedLink(sharedLink),
  },
  {
    name: 'editing a user',
    parent: ({ user }: ModalSeed) => Route.viewUser(user),
    modal: ({ user }: ModalSeed) => Route.editUser(user),
  },
  {
    name: 'editing a library',
    parent: ({ library }: ModalSeed) => Route.viewLibrary(library),
    modal: ({ library }: ModalSeed) => Route.editLibrary(library),
  },
  { name: 'creating a user', parent: () => Route.users(), modal: () => Route.newUser() },
  { name: 'creating a library', parent: () => Route.libraries(), modal: () => Route.newLibrary() },
];

type ModalSeed = Record<'sharedLink' | 'user' | 'library', { id: string }>;

for (const { name, parent, modal } of modals) {
  test(`closing the modal for ${name} goes back`, async ({ page, data, app }) => {
    const sharedLink = factory.sharedLink();
    const user = factory.user();
    const library = factory.library();
    data.addSharedLinks(sharedLink).addUsers(user).addLibraries(library);
    const seed = { sharedLink, user, library };
    await page.goto(parent(seed));
    await app.linkTo(modal(seed)).click();
    await expect(app.dialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(parent(seed));

    await page.goBack();
    await expect(page).toHaveURL('about:blank');
  });
}
