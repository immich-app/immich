import { queryClient } from '#lib/queries/client.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { Route } from '#lib/route.ts';
import { test } from '#test/unit/fixtures.ts';
import { ConfigSource } from '@immich/sdk';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

test('finishes onboarding as a user', async ({ data, router, render, settle, api, app }) => {
  data.user.isAdmin = false;
  data.isOnboarded = false;
  await router.goto(Route.onboarding({ step: 'mobile_app' }));
  await render(Page, load);

  await app.onboarding.doneButton.click();
  await settle();

  expect(api.setUserOnboarding).toHaveBeenCalledWith({ body: { isOnboarded: true } });
  expect(api.updateAdminOnboarding).not.toHaveBeenCalled();
  await expect.poll(() => router.url.pathname).toBe('/photos');
});

test('finishes onboarding as an admin', async ({ data, router, render, settle, api, app }) => {
  data.isOnboarded = false;
  data.serverConfig.isOnboarded = false;
  data.seenAdminOnboardingSteps.add('server_privacy').add('storage_template').add('backup');
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
  await router.goto(Route.onboarding({ step: 'mobile_app' }));
  await render(Page, load);

  await app.onboarding.doneButton.click();
  await settle();

  expect(api.updateAdminOnboarding).toHaveBeenCalledWith({ body: { isOnboarded: true } });
  expect(api.setUserOnboarding).toHaveBeenCalledWith({ body: { isOnboarded: true } });
  await expect.poll(() => router.url.pathname).toBe('/photos');
});

test('stays on the last step when finishing as an admin fails', async ({
  data,
  router,
  render,
  settle,
  api,
  logger,
  app,
}) => {
  data.isOnboarded = false;
  data.serverConfig.isOnboarded = false;
  data.seenAdminOnboardingSteps.add('server_privacy').add('storage_template').add('backup');
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
  api.on({ updateAdminOnboarding: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }) });
  await router.goto(Route.onboarding({ step: 'mobile_app' }));
  await render(Page, load);

  await app.onboarding.doneButton.click();
  await settle();

  expect(api.updateAdminOnboarding).toHaveBeenCalled();
  expect(api.setUserOnboarding).not.toHaveBeenCalled();
  expect(router.url.pathname).toBe('/auth/onboarding');
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
});

test('keeps a locked storage template off', async ({ data, router, render, app }) => {
  data.serverConfig.isOnboarded = false;
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
  data.adminConfigFields = [
    {
      key: 'storageTemplate.enabled',
      envName: 'IMMICH_CONFIG_STORAGE_TEMPLATE_ENABLED',
      value: false,
      sources: [
        { source: ConfigSource.Default, value: false },
        { source: ConfigSource.Env, value: false },
      ],
      isEditable: false,
    },
  ];
  await router.goto(Route.onboarding({ step: 'storage_template' }));
  await render(Page, load);

  await expect.element(app.admin.settings.storageTemplate.option('admin.storage_template_option_none')).toBeChecked();
});

test('acknowledges only the pending admin step and returns to the destination', async ({
  data,
  router,
  render,
  settle,
  api,
  app,
}) => {
  data.adminOnboardingSteps = ['backup'];
  await router.goto(Route.onboarding({ step: 'backup', continue: '/albums' }));
  await render(Page, load);

  await app.onboarding.doneButton.click();
  await settle();

  expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'backup' } });
  expect(api.updateAdminOnboarding).not.toHaveBeenCalled();
  expect(api.setUserOnboarding).not.toHaveBeenCalled();
  expect(router.url.pathname).toBe('/albums');
});

test('redirects an already completed flow back to its destination', async ({ router, render }) => {
  await router.goto(Route.onboarding({ step: 'backup', continue: '/albums' }));
  await expect(render(Page, load)).rejects.toThrow('redirected to /albums');
});

test('records completed personal onboarding before continuing to a pending admin step', async ({
  data,
  router,
  render,
  settle,
  api,
}) => {
  data.isOnboarded = false;
  data.adminOnboardingSteps = ['backup'];
  await router.goto(Route.onboarding({ step: 'mobile_app' }));
  await render(Page, load);

  await page.getByRole('button', { name: 'admin.backup_onboarding_title', exact: true }).last().click();
  await settle();

  expect(api.setUserOnboarding).toHaveBeenCalledWith({ body: { isOnboarded: true } });
  expect(api.updateMyAdminOnboarding).not.toHaveBeenCalled();
  expect(router.url.searchParams.get('step')).toBe('backup');
});

test('rejects a server step deep link from a non-admin', async ({ data, router, render, api }) => {
  data.user.isAdmin = false;
  data.isOnboarded = false;
  await router.goto(Route.onboarding({ step: 'backup' }));

  await expect(render(Page, load)).rejects.toThrow('redirected to /auth/onboarding?step=hello');
  expect(api.getMyAdminOnboarding).not.toHaveBeenCalled();
});

test('redirects an unknown step to the first pending admin step', async ({ data, router, render }) => {
  data.adminOnboardingSteps = ['backup'];
  await router.goto(Route.onboarding({ step: 'unknown' }));
  await expect(render(Page, load)).rejects.toThrow('redirected to /auth/onboarding?step=backup');
});

test('waits for settings to save before acknowledging a step', async ({
  data,
  api,
  router,
  render,
  settle,
  app,
  logger,
}) => {
  data.adminOnboardingSteps = ['server_privacy'];
  api.on({ updateAdminConfig: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }) });
  await router.goto(Route.onboarding({ step: 'server_privacy' }));
  await render(Page, load);

  await page.getByRole('switch').first().click();
  await app.onboarding.doneButton.click();
  await settle();

  expect(api.updateAdminConfig).toHaveBeenCalled();
  expect(api.updateMyAdminOnboarding).not.toHaveBeenCalled();
  expect(router.url.pathname).toBe(Route.onboarding());
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
});

test('skips settings and acknowledges the step without saving', async ({ data, api, router, render, settle }) => {
  data.adminOnboardingSteps = ['server_privacy'];
  await router.goto(Route.onboarding({ step: 'server_privacy' }));
  await render(Page, load);

  await page.getByRole('button', { name: 'skip', exact: true }).click();
  await settle();

  expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'server_privacy' } });
  expect(api.updateAdminConfig).not.toHaveBeenCalled();
  expect(router.url.pathname).toBe(Route.photos());
});

test('saves settings when going back and keeps the admin step pending', async ({
  data,
  api,
  router,
  render,
  settle,
}) => {
  data.isOnboarded = false;
  data.adminOnboardingSteps = ['server_privacy'];
  const wasEnabled = data.adminConfig.map.enabled;
  await router.goto(Route.onboarding({ step: 'server_privacy' }));
  await render(Page, load);

  await page.getByRole('switch').first().click();
  await page.getByRole('button', { name: 'language', exact: true }).click();
  await settle();

  expect(api.updateAdminConfig).toHaveBeenCalledWith({
    body: expect.objectContaining({ map: expect.objectContaining({ enabled: !wasEnabled }) }),
  });
  expect(api.updateMyAdminOnboarding).not.toHaveBeenCalled();
  expect(router.url.searchParams.get('step')).toBe('language');
});
