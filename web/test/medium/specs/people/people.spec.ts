import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';

test('searching shows only the matching people', async ({ page, data, api, app }) => {
  data.addPeople([factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })]);
  await page.goto(Route.people());
  await expect(app.people.thumbnail('Bob')).toBeVisible();

  await app.people.searchInput.fill('ali');
  await app.people.searchInput.press('Enter');

  await expect(app.people.thumbnail('Bob')).toBeHidden();
  await expect(app.people.thumbnail('Alice')).toBeVisible();
  expect(api.getAllPeople).toHaveBeenCalledWith({ params: { withHidden: true, name: 'ali' } });
});

const thumbnailPages = [
  { name: 'people', route: () => Route.people() },
  { name: 'explore', route: () => Route.explore() },
  { name: 'person', route: (person: { id: string }) => Route.viewPerson(person) },
];

for (const { name, route } of thumbnailPages) {
  test(`${name} page refreshes a face once its thumbnail is ready`, async ({ page, data, api, app }) => {
    const alice = factory.person({ name: 'Alice' });
    data.addPeople(alice);
    await page.goto(route(alice));
    await expect(app.people.thumbnail('Alice')).toHaveAttribute('src', /updatedAt=2025-01-01/);

    api.emit('on_person_thumbnail', alice.id);

    await expect(app.people.thumbnail('Alice')).not.toHaveAttribute('src', /updatedAt=2025-01-01/);
  });
}
