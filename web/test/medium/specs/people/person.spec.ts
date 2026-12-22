import { Route } from '#lib/route.ts';
import type { MockData } from '#test/common/data.ts';
import { factory } from '#test/common/factories.ts';
import { yearMonthOf } from '#test/common/timeline.ts';
import type { App } from '#test/medium/app.ts';
import { expect, test } from '#test/medium/fixtures.ts';
import type { Mock } from '#test/medium/mocks/mock.ts';
import { AssetVisibility, type AssetResponseDto, type PersonResponseDto } from '@immich/sdk';
import type { BrowserContext, Page } from '@playwright/test';

type Arrival = { page: Page; context: BrowserContext; data: MockData; api: Mock['api']; app: App };

test('renaming a person to an existing name offers a merge', async ({ page, data, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const unnamed = factory.person({ name: '' });
  data.addPeople([alice, unnamed]);
  await page.goto(Route.viewPerson(unnamed));

  await app.person.editNameButton.click();
  await app.person.nameInput.fill('alice');
  await app.person.doneButton.click();

  await expect(app.person.mergeDialog('Alice')).toBeVisible();
  expect(api.searchPerson).toHaveBeenCalledWith({ params: { name: 'alice', withHidden: true } });
  expect(api.updatePerson).not.toHaveBeenCalled();
});

test('renaming a person to a new name saves it', async ({ page, data, api, app }) => {
  const unnamed = factory.person({ name: '' });
  data.addPeople(unnamed);
  await page.goto(Route.viewPerson(unnamed));

  await app.person.editNameButton.click();
  await app.person.nameInput.fill('Bob');
  await app.person.doneButton.click();

  await expect.poll(() => api.updatePerson.calls.length).toBe(1);
  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: unnamed.id }, body: { name: 'Bob' } });
});

test('renaming to an accented existing name offers a merge', async ({ page, data, api, app }) => {
  const unnamed = factory.person({ name: '' });
  data.addPeople([factory.person({ name: 'Amélie' }), unnamed]);
  await page.goto(Route.viewPerson(unnamed));

  await app.person.editNameButton.click();
  await app.person.nameInput.fill('amelie');
  await app.person.doneButton.click();

  await expect(app.person.mergeDialog('Amélie')).toBeVisible();
  expect(api.updatePerson).not.toHaveBeenCalled();
});

test('swapping the merge suggestion shows the swapped faces', async ({ page, data, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const unnamed = factory.person({ name: 'Unknown' });
  data.addPeople([alice, unnamed]);
  await page.goto(Route.viewPerson(unnamed));
  await app.person.editNameButton.click();
  await app.person.nameInput.fill('alice');
  await app.person.doneButton.click();

  await app.person.swapMergeDirectionButton.click();

  await expect(app.person.dialogThumbnail('Alice')).toHaveAttribute('src', new RegExp(alice.id));
  await expect(app.person.dialogThumbnail('Unknown')).toHaveAttribute('src', new RegExp(unnamed.id));
});

test('merging into the suggestion opens it without renaming', async ({ page, data, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const unnamed = factory.person({ name: 'Unknown' });
  data.addPeople([alice, unnamed]);
  await page.goto(Route.viewPerson(unnamed));
  await app.person.editNameButton.click();
  await app.person.nameInput.fill('Alice');
  await app.person.doneButton.click();

  await app.dialogButton('yes').click();

  await expect(page).toHaveURL(new RegExp(`/people/${alice.id}`));
  expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [alice.id, unnamed.id] } });
  expect(api.updatePerson).not.toHaveBeenCalled();
});

test('swapping the merge suggestion keeps the new name', async ({ page, data, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const unnamed = factory.person({ name: 'Unknown' });
  data.addPeople([alice, unnamed]);
  await page.goto(Route.viewPerson(unnamed));
  await app.person.editNameButton.click();
  await app.person.nameInput.fill('Alice');
  await app.person.doneButton.click();
  await app.person.swapMergeDirectionButton.click();

  await app.dialogButton('yes').click();

  await expect.poll(() => api.updatePerson.calls.length).toBe(1);
  expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [unnamed.id, alice.id] } });
  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: unnamed.id }, body: { name: 'Alice' } });
});

test('swapping the merge direction shows the swapped faces', async ({ page, data, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const bob = factory.person({ name: 'Bob' });
  data.addPeople([alice, bob]);
  await page.goto(Route.viewPerson(alice, { action: 'merge' }));
  await app.person.face('Bob').click();

  await app.person.swapMergeDirectionButton.click();

  await expect(page).toHaveURL(new RegExp(`/people/${bob.id}`));
  await expect(app.person.thumbnail('Bob')).toHaveAttribute('src', new RegExp(bob.id));
  await expect(app.person.thumbnail('Alice')).toHaveAttribute('src', new RegExp(alice.id));
});

test('escape on the person details goes back', async ({ page, data, app }) => {
  const alice = factory.person({ name: 'Alice' });
  data.addPeople(alice);
  await page.goto(Route.people());
  await app.people.thumbnail('Alice').click();
  await expect(app.person.editNameButton).toBeVisible();

  await app.person.editNameButton.focus();
  await page.keyboard.press('Escape');

  await expect(page).toHaveURL(Route.people());
});

test('going back from an asset opened by url shows the person, then explore', async ({ page, data, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const asset = factory.personAsset(alice);
  data.addAssets(asset).addPeople(alice);
  await page.goto(`${Route.viewPerson(alice)}/photos/${asset.id}`);
  await app.viewer.waitForAsset(asset);
  await app.viewer.backButton.click();
  await expect(page).toHaveURL(`${Route.viewPerson(alice)}?at=${asset.id}`);

  await app.person.backButton.click();

  await expect(page).toHaveURL(Route.explore());
});

type Seed = { person: PersonResponseDto; asset: AssetResponseDto };

const arrivals = [
  {
    name: 'opened directly',
    target: 'explore',
    expected: () => Route.explore(),
    arrive: ({ page }: Arrival, { person }: Seed) => page.goto(Route.viewPerson(person)),
  },
  {
    name: 'opened after logging in',
    target: 'explore',
    expected: () => Route.explore(),
    arrive: async ({ page, context, data, api, app }: Arrival, { person }: Seed) => {
      await context.clearCookies();
      await page.goto(Route.viewPerson(person));
      await app.login.signIn({ email: data.user.email, password: 'password' });
      expect(api.login).toHaveBeenCalledWith({ body: { email: data.user.email, password: 'password' } });
    },
  },
  {
    name: 'opened from a photo',
    target: 'the photo',
    expected: ({ asset }: Seed) => Route.viewAsset(asset),
    arrive: async ({ page, app }: Arrival, { asset }: Seed) => {
      await page.goto(Route.viewAsset(asset));
      await app.viewer.openDetailPanel();
      await app.viewer.personThumbnail('Alice').click();
    },
  },
];

for (const { name, target, expected, arrive } of arrivals) {
  test(`back arrow when ${name} goes to ${target}`, async ({ page, context, data, api, app }) => {
    const person = factory.person({ name: 'Alice' });
    const asset = factory.asset();
    data.addAssets(asset).addPeople(person).addFaces(asset.id, factory.face({ person }));
    await arrive({ page, context, data, api, app }, { person, asset });
    await expect(app.person.editNameButton).toBeVisible();

    await app.person.backButton.click();

    await expect(page).toHaveURL(expected({ person, asset }));
  });
}

test('selects a featured photo from the timeline', async ({ page, data, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const asset = factory.personAsset(alice);
  data.addAssets(asset).addPeople(alice);
  await page.goto(Route.viewPerson(alice));
  await app.person.menuButton.click();
  await app.person.menuItem('select_featured_photo').click();

  await app.person.asset(asset).click();

  await expect(app.toast('feature_photo_updated')).toBeVisible();
  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: alice.id }, body: { featureFaceAssetId: asset.id } });
});

test('refreshes the face once the new featured photo is ready', async ({ page, data, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const asset = factory.personAsset(alice, { width: 4000, height: 3000 });
  data
    .addAssets(asset)
    .addPeople(alice)
    .addFaces(asset.id, factory.face({ person: alice }));
  await page.goto(`${Route.viewPerson(alice)}/photos/${asset.id}`);
  await app.viewer.waitForAsset(asset);
  await app.viewer.openDetailPanel();
  await app.viewer.setFeaturedPhoto();
  await expect.poll(() => api.updatePerson.calls.length).toBe(1);

  api.emit('on_person_thumbnail', alice.id);

  await expect(app.viewer.personThumbnail('Alice')).not.toHaveAttribute('src', /updatedAt=2025-01-01/);
  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: alice.id }, body: { featureFaceAssetId: asset.id } });
});

test('archiving from the viewer removes the asset from the person page', async ({ page, data, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const asset = factory.personAsset(alice, { fileCreatedAt: '2026-06-20T12:00:00.000Z' });
  const next = factory.personAsset(alice, { fileCreatedAt: '2026-06-10T12:00:00.000Z' });
  data.addAssets([asset, next]).addPeople(alice);
  await page.goto(Route.viewPerson(alice));
  await app.timeline.thumbnail(asset).click();
  await app.viewer.waitForAsset(asset);

  await app.viewer.archive();

  await app.viewer.waitForAsset(next);
  await app.viewer.backButton.click();
  await expect(app.timeline.thumbnail(next)).toBeVisible();
  await expect(app.timeline.thumbnail(asset)).toHaveCount(0);
  expect(api.updateAsset).toHaveBeenCalledWith({
    params: { id: asset.id },
    body: { visibility: AssetVisibility.Archive },
  });
});

test('switching person from the viewer keeps loading the new timeline', async ({ page, data, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const bob = factory.person({ name: 'Bob' });
  const bobAssets = factory.timeline({ years: 1 }).map((asset) => ({ ...asset, people: [bob] }));
  const shared = factory.asset({ people: [alice, bob], fileCreatedAt: '2025-06-01T12:00:00.000Z' });
  data
    .addAssets([shared, ...bobAssets])
    .addPeople([alice, bob])
    .addFaces(shared.id, [factory.face({ person: alice }), factory.face({ person: bob })]);
  await page.goto(Route.viewPerson(alice));
  await app.timeline.thumbnail(shared).click();
  await app.viewer.waitForAsset(shared);
  await app.viewer.openDetailPanel();

  await app.viewer.personThumbnail('Bob').click();

  await expect(page).toHaveURL(new RegExp(`/people/${bob.id}`));
  const oldestMonth = yearMonthOf(bobAssets.at(-1)!);
  await app.timeline.scrubber(oldestMonth).click({ force: true });
  await expect.poll(() => app.timeline.renderedMonths()).toContain(oldestMonth);
});
