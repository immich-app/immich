import { Route } from '#lib/route.ts';
import { expect, test } from '#test/medium/fixtures.ts';

test('server statistics use decimal units for totals and per user usage', async ({ page, data, api }) => {
  const stats = { photos: 1, videos: 1, usagePhotos: 1_000_000, usageVideos: 999_000_000, usage: 1_000_000_000 };
  api.on({
    getServerStatistics: () => ({
      json: {
        ...stats,
        usageByUser: [{ ...stats, userId: data.user.id, userName: data.user.name, quotaSizeInBytes: 2_000_000_000 }],
      },
    }),
  });

  await page.goto(Route.systemStatistics());

  await expect(page.getByLabel('1 GB', { exact: true })).toBeVisible();
  await expect(page.getByText('1 (1 MB)')).toBeVisible();
  await expect(page.getByText('1 (999 MB)')).toBeVisible();
  await expect(page.getByText('1 GB / 2 GB')).toBeVisible();
});

test('OAuth shows the equivalent in GB and saves the original quota unit', async ({ page, data, api }) => {
  data.adminConfig.oauth.enabled = true;
  data.adminConfig.oauth.defaultStorageQuota = 25;

  await page.goto(Route.systemSettings());
  await page.getByText('admin.authentication_settings', { exact: true }).click();
  await page.getByText('admin.oauth_settings', { exact: true }).click();
  const quota = page.getByLabel('admin.oauth_storage_quota_default', { exact: true });
  await expect(quota).toHaveValue('25');
  await expect(page.getByText('26.84 GB')).toBeVisible();

  await quota.clear();
  await expect(page.getByText('26.84 GB')).toHaveCount(0);
  await expect(page.getByText('0 GB', { exact: true })).toHaveCount(0);
  await quota.fill('0');
  await expect(page.getByText('0 GB', { exact: true })).toBeVisible();
  await quota.fill('1024');
  await expect(page.getByText('1,099.51 GB')).toBeVisible();
  await page.getByRole('button', { name: 'save', exact: true }).click();

  await expect(page.getByText('settings_saved')).toBeVisible();
  expect(api.updateAdminConfig).toHaveBeenCalledWith({
    body: expect.objectContaining({ oauth: expect.objectContaining({ defaultStorageQuota: 1024 }) }),
  });
});
