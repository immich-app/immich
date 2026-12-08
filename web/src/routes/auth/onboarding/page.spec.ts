import en from '#i18n/en.json';
import { UUID_REGEX } from '#lib/constants.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { Route } from '#lib/route.ts';
import type { MockData } from '#test/common/data.ts';
import type { MockApi } from '#test/common/dispatcher.ts';
import { test } from '#test/unit/fixtures.ts';
import { ConfigSource, GeocoderPreset, GeocoderUpdates } from '@immich/sdk';
import { addMessages, locale } from 'svelte-i18n';
import { describe, expect } from 'vitest';
import { page } from 'vitest/browser';
import '../../../app.css';
import Page from './+page.svelte';
import { load } from './+page.ts';

test('finishes onboarding as a user', async ({ data, router, render, settle, api, app }) => {
  data.user.isAdmin = false;
  data.isOnboarded = false;
  await router.goto(Route.onboarding({ step: 'mobile_app' }));
  await render(Page, load);

  await app.onboarding.doneButton.click();
  await settle();

  expect(api.getGeocoderStatus).not.toHaveBeenCalled();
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

test('shows the active download on Mobile App until it finishes', async ({ data, router, render }) => {
  data.isOnboarded = false;
  data.geocoderStatus.enabled = true;
  data.geocoderStatus.download = { preset: GeocoderPreset.Standard, percent: 63 };
  await router.goto(Route.onboarding({ step: 'mobile_app' }));
  await render(Page, load);
  addMessages('en', en);
  await locale.set('en');
  try {
    await expect.element(page.getByRole('status')).toHaveTextContent('Downloading Places and landmarks 63%');
    data.geocoderStatus.download.custom = true;
    await queryClient.invalidateQueries({ queryKey: QueryKeys.geocoderStatus() });
    await expect.element(page.getByRole('status')).toHaveTextContent('Downloading Custom 63%');
    delete data.geocoderStatus.download;
    await queryClient.invalidateQueries({ queryKey: QueryKeys.geocoderStatus() });
    await expect.element(page.getByRole('status')).not.toBeInTheDocument();
  } finally {
    await locale.set('dev');
  }
});

describe('geocoder step', () => {
  const preset = (name: string) => page.getByRole('radio', { name, exact: false });
  const regeocodeCheckbox = () => page.getByRole('checkbox', { name: 'admin.geocoder_lookup_existing', exact: true });

  const showGeocoderStep = (data: MockData) => {
    data.adminOnboardingSteps = ['geocoder'];
    data.geocoderPresets.catalogDate = '2026-12-03';
    data.legacyPhotoCount = 7;
    for (const card of data.geocoderPresets.presets) {
      card.available = true;
      card.selection = data.geocoderPresets.presets[0].selection;
    }
  };

  const recordSaveOrder = (data: MockData, api: MockApi) => {
    const calls: string[] = [];
    api.on({
      updateAdminConfig: ({ body }) => {
        calls.push('config');
        return { json: data.updateAdminConfig(body) };
      },
      createGeocodeRequest: ({ body }) => {
        calls.push('request');
        return { status: 201, json: { requestId: body.requestId, queued: false } };
      },
      updateMyAdminOnboarding: ({ body }) => {
        calls.push('acknowledge');
        data.seenAdminOnboardingSteps.add(body.stepId);
        return { status: 204 };
      },
    });
    return calls;
  };

  test.beforeEach(async ({ data, router }) => {
    showGeocoderStep(data);
    await router.goto(Route.onboarding({ step: 'geocoder', continue: '/albums' }));
  });

  test('shows the included Cities dataset selected and re-geocoding unchecked', async ({ render }) => {
    await render(Page, load);

    await expect.element(page.getByText('admin.geocoder_upgrade_title', { exact: true })).toBeVisible();
    await expect.element(preset('admin.geocoder_preset_cities')).toBeChecked();
    await expect.element(page.getByText('admin.geocoder_included', { exact: true })).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_privacy_futo', { exact: false })).toBeVisible();
    await expect.element(regeocodeCheckbox()).not.toBeChecked();
  });

  test('shows the selection and dataset mirror another admin saved', async ({ data, render }) => {
    data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets;
    data.adminConfig.reverseGeocoding.geocoder.updates = GeocoderUpdates.Mirror;
    await render(Page, load);

    await expect.element(preset('admin.geocoder_preset_streets')).toBeChecked();
    await expect.element(page.getByText('admin.geocoder_privacy_futo', { exact: false })).toBeVisible();
    await expect
      .element(page.getByText('admin.geocoder_preset_needs_updates', { exact: true }))
      .not.toBeInTheDocument();
  });

  test.for([
    [GeocoderUpdates.Mirror, 'admin.geocoder_privacy_local', 'admin.geocoder_privacy'],
    [GeocoderUpdates.Off, 'admin.geocoder_nightly_off', 'admin.geocoder_privacy'],
  ] as const)(
    'describes a mounted dataset mirror as read on this server while updates are %s',
    async ([updates, localNotice, remoteNotice], { data, render }) => {
      data.adminConfig.reverseGeocoding.geocoder.updates = updates;
      data.adminConfig.reverseGeocoding.geocoder.mirrorUrl = 'file:///mnt/geocoder';
      await render(Page, load);

      await expect.element(page.getByText(localNotice, { exact: false })).toBeVisible();
      await expect.element(page.getByText(new RegExp(remoteNotice + '\\b'))).not.toBeInTheDocument();
    },
  );

  test('acknowledges an unchanged selection without saving it', async ({ render, settle, api, app, router }) => {
    await render(Page, load);

    await app.onboarding.doneButton.click();
    await settle();

    expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
    expect(api.updateAdminConfig).not.toHaveBeenCalled();
    expect(api.createGeocodeRequest).not.toHaveBeenCalled();
    expect(router.url.pathname).toBe('/albums');
  });

  test('keeps a preset another admin saves while the step is open', async ({ data, render, settle, api, app }) => {
    await render(Page, load);

    data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets;
    await queryClient.invalidateQueries({ queryKey: QueryKeys.adminConfig(), exact: true });
    await expect.element(preset('admin.geocoder_preset_streets')).toBeChecked();
    await regeocodeCheckbox().click();
    await app.onboarding.doneButton.click();
    await settle();

    expect(api.updateAdminConfig).not.toHaveBeenCalled();
    expect(api.createGeocodeRequest).toHaveBeenCalledWith({
      body: {
        requestId: expect.stringMatching(UUID_REGEX),
        preset: GeocoderPreset.Streets,
        customize: data.adminConfig.reverseGeocoding.geocoder.customize,
      },
    });
    expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
  });

  test('saves a new preset before acknowledging the step', async ({ data, render, settle, api, app }) => {
    const calls = recordSaveOrder(data, api);
    await render(Page, load);

    await preset('admin.geocoder_preset_standard').click();
    await expect
      .element(page.getByText('admin.geocoder_preset_needs_updates', { exact: true }))
      .not.toBeInTheDocument();
    await app.onboarding.doneButton.click();
    await settle();

    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        reverseGeocoding: expect.objectContaining({
          geocoder: expect.objectContaining({ preset: GeocoderPreset.Standard }),
        }),
      }),
    });
    expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
    expect(api.createGeocodeRequest).not.toHaveBeenCalled();
    expect(calls).toEqual(['config', 'acknowledge']);
  });

  test('requests a re-geocode of the saved selection before acknowledging the step', async ({
    data,
    render,
    settle,
    api,
    app,
  }) => {
    const calls = recordSaveOrder(data, api);
    await render(Page, load);

    await preset('admin.geocoder_preset_standard').click();
    await regeocodeCheckbox().click();
    await app.onboarding.doneButton.click();
    await settle();

    expect(api.updateAdminConfig).toHaveBeenCalled();
    expect(api.createGeocodeRequest).toHaveBeenCalledWith({
      body: {
        requestId: expect.stringMatching(UUID_REGEX),
        preset: GeocoderPreset.Standard,
        customize: data.adminConfig.reverseGeocoding.geocoder.customize,
      },
    });
    expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
    expect(calls).toEqual(['config', 'request', 'acknowledge']);
  });

  test('requests a re-geocode of an unchanged selection', async ({ data, render, settle, api, app }) => {
    await render(Page, load);

    await regeocodeCheckbox().click();
    await app.onboarding.doneButton.click();
    await settle();

    expect(api.updateAdminConfig).not.toHaveBeenCalled();
    expect(api.createGeocodeRequest).toHaveBeenCalledWith({
      body: {
        requestId: expect.stringMatching(UUID_REGEX),
        preset: GeocoderPreset.Cities,
        customize: data.adminConfig.reverseGeocoding.geocoder.customize,
      },
    });
    expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
  });

  test('keeps the step pending when the re-geocode request fails', async ({
    render,
    settle,
    api,
    app,
    router,
    logger,
  }) => {
    api.on({ createGeocodeRequest: () => ({ status: 400, json: { message: 'Bad request', statusCode: 400 } }) });
    await render(Page, load);

    await regeocodeCheckbox().click();
    await app.onboarding.doneButton.click();
    await settle();

    expect(api.createGeocodeRequest).toHaveBeenCalled();
    expect(api.updateMyAdminOnboarding).not.toHaveBeenCalled();
    expect(router.url.pathname).toBe(Route.onboarding());
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
  });

  test('reuses the request ID only for retries of the same saved selection', async ({
    render,
    app,
    api,
    settle,
    logger,
  }) => {
    api.on({ createGeocodeRequest: () => ({ status: 503, json: { message: 'Unavailable', statusCode: 503 } }) });
    await render(Page, load);
    await regeocodeCheckbox().click();
    await app.onboarding.doneButton.click();
    await settle();
    await app.onboarding.doneButton.click();
    await settle();
    await preset('admin.geocoder_preset_standard').click();
    await app.onboarding.doneButton.click();
    await settle();
    const ids = api.createGeocodeRequest.calls.map(({ body }) => body.requestId);
    expect(api.createGeocodeRequest).toHaveBeenCalled();
    expect(api.updateAdminConfig).toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  test('holds Done and reserves the checkbox space until the count succeeds after retry', async ({
    render,
    app,
    api,
    data,
  }) => {
    data.geocoderPresets.freeBytes = 1024;
    const count = Promise.withResolvers<void>();
    let retry = false;
    api.on({
      getGeocoderLegacyCount: async () => {
        await count.promise;
        return retry ? { json: { count: 7 } } : { status: 503, json: { message: 'Unavailable', statusCode: 503 } };
      },
    });
    await render(Page, load);
    const card = document.querySelector<HTMLElement>('#onboarding-card')!;
    await expect.element(app.onboarding.doneButton).toBeDisabled();
    await expect.element(preset('admin.geocoder_preset_standard')).toBeEnabled();
    await expect.element(page.getByText('admin.geocoder_free_on_server')).toBeVisible();
    const height = card.clientHeight;
    count.resolve();
    const again = page.getByRole('button', { name: 'retry' });
    await expect.element(again).toBeVisible();
    expect(card.clientHeight).toBe(height);
    retry = true;
    await again.click();
    await expect.element(regeocodeCheckbox()).toBeVisible();
    await expect.element(app.onboarding.doneButton).toBeEnabled();
    expect(card.clientHeight).toBe(height);
  });

  test('saves an unmodified Custom base without waiting for nightly figures', async ({ data, render, app, api }) => {
    const stalled = Promise.withResolvers<void>();
    api.on({
      getGeocoderPresets: async ({ params }) => {
        if (params?.includeNightly !== false) await stalled.promise;
        return { json: data.geocoderPresets };
      },
    });
    try {
      await render(Page, load);
      await preset('admin.geocoder_custom').click();
      await app.onboarding.doneButton.click();
      await expect.poll(() => api.updateMyAdminOnboarding.calls.length).toBe(1);
      expect(api.updateAdminConfig).toHaveBeenCalled();
      expect(api.updateMyAdminOnboarding).toHaveBeenCalled();
    } finally {
      stalled.resolve();
    }
  });

  test('requests no re-geocode when the new preset fails to save', async ({
    render,
    settle,
    api,
    app,
    router,
    logger,
  }) => {
    api.on({ updateAdminConfig: () => ({ status: 400, json: { message: 'Bad request', statusCode: 400 } }) });
    await render(Page, load);

    await preset('admin.geocoder_preset_standard').click();
    await regeocodeCheckbox().click();
    await app.onboarding.doneButton.click();
    await settle();

    expect(api.updateAdminConfig).toHaveBeenCalled();
    expect(api.createGeocodeRequest).not.toHaveBeenCalled();
    expect(api.updateMyAdminOnboarding).not.toHaveBeenCalled();
    expect(router.url.pathname).toBe(Route.onboarding());
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
  });

  test('locks the preset set by an environment variable', async ({ data, render }) => {
    const envName = 'IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_PRESET';
    data.adminConfigFields = [
      {
        key: 'reverseGeocoding.geocoder.preset',
        envName,
        value: GeocoderPreset.Cities,
        sources: [{ source: ConfigSource.Env, value: GeocoderPreset.Cities }],
        isEditable: false,
      },
    ];
    await render(Page, load);

    await expect.element(preset('admin.geocoder_preset_standard')).toBeDisabled();
    await expect.element(page.getByText('admin.geocoder_choice_locked')).toBeVisible();
    await expect.element(regeocodeCheckbox()).toBeEnabled();
  });

  test('hides the checkbox for an empty legacy photo library and shows only Done', async ({ data, render }) => {
    data.legacyPhotoCount = 0;
    await render(Page, load);
    await expect.element(regeocodeCheckbox()).not.toBeInTheDocument();
    await expect.element(page.getByRole('progressbar')).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'skip' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'done' })).toBeVisible();
  });
});
