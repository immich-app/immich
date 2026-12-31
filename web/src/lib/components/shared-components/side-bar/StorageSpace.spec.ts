import StorageSpace from '#lib/components/shared-components/side-bar/StorageSpace.svelte';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

test('shows personal usage without a meter when the quota is unlimited', async ({ data, api }) => {
  data.user.isAdmin = false;
  data.user.quotaSizeInBytes = null;
  data.user.quotaUsageInBytes = 5_000_000_000;
  await authManager.load();
  await render(StorageSpace);

  await expect.element(page.getByText('storage_usage_unlimited', { exact: true })).toBeVisible();
  await expect.element(page.getByLabelText('unlimited')).toBeVisible();
  await expect.element(page.getByRole('meter')).not.toBeInTheDocument();
  expect(api.getStorage).not.toHaveBeenCalled();
});

test('shows a meter of personal usage against the quota', async ({ data }) => {
  data.user.isAdmin = true;
  data.user.quotaSizeInBytes = 10_000_000_000;
  data.user.quotaUsageInBytes = 5_000_000_000;
  await authManager.load();
  await render(StorageSpace);

  await expect.element(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '0.5');
  await expect.element(page.getByLabelText('unlimited')).not.toBeInTheDocument();
});

test('shows a meter of server disk usage for an admin with an unlimited quota', async ({ data, api }) => {
  data.user.isAdmin = true;
  data.user.quotaSizeInBytes = null;
  data.user.quotaUsageInBytes = 5_000_000_000;
  data.storage.diskUseRaw = 25_000_000_000;
  data.storage.diskSizeRaw = 100_000_000_000;
  await authManager.load();
  await render(StorageSpace);

  await expect.element(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '0.25');
  await expect.element(page.getByLabelText('unlimited')).not.toBeInTheDocument();
  expect(api.getStorage).toHaveBeenCalled();
});
