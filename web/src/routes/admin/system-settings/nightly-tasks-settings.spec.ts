import { Route } from '#lib/route.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

test('turns off the nightly place dataset check', async ({ router, render, settle, api, app }) => {
  await router.goto(Route.systemSettings());
  await render(Page, load);
  await app.admin.settings.open('admin.nightly_tasks_settings');

  const geocoderUpdate = page.getByRole('switch', { name: 'admin.nightly_tasks_geocoder_update_setting', exact: true });
  await expect.element(geocoderUpdate).toBeChecked();
  await geocoderUpdate.click();
  await app.admin.settings.saveButton.click();
  await settle();

  expect(api.updateAdminConfig).toHaveBeenCalledWith({
    body: expect.objectContaining({ nightlyTasks: expect.objectContaining({ geocoderUpdate: false }) }),
  });
});
