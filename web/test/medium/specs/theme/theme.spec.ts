import { Route } from '#lib/route.ts';
import { expect, test } from '#test/medium/fixtures.ts';

test('unreadable stored theme falls back to the system theme', async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(Route.photos());
  await page.evaluate(() => localStorage.setItem('immich-ui-theme', 'dark'));

  await page.reload();

  await expect(app.navbar.logoLink.getByRole('img')).toHaveAttribute('src', /immich-logo-inline-light/);
  await expect(app.document).not.toContainClass('dark');
});
