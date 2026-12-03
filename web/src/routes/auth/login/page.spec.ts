import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getPublicConfigQuery } from '#lib/queries/config-public.query.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { Route } from '#lib/route.ts';
import type { App } from '#test/unit/app.ts';
import { test } from '#test/unit/fixtures.ts';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { expect, vi } from 'vitest';
import Page from './+page.svelte';
import { load } from './+page.ts';

const credentials = { email: 'admin@immich.cloud', password: 'password' };

vi.mock('@simplewebauthn/browser', { spy: true });

const submitLogin = async (app: App) => {
  await app.auth.input('email').fill(credentials.email);
  await app.auth.input('password').fill(credentials.password);
  await app.auth.loginButton.click();
};

test('logs in and continues to the requested page', async ({ router, render, settle, api, app }) => {
  await router.goto(Route.login({ continue: '/albums' }));
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  expect(router.url.pathname).toBe(Route.albums());
});

test('logs in and continues to the photos page by default', async ({ router, render, settle, api, app }) => {
  await router.goto(Route.login());
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  expect(router.url.pathname).toBe(Route.photos());
});

test('shows an error for invalid credentials', async ({ router, render, settle, api, app }) => {
  api.on({ login: () => ({ status: 401, json: { message: 'Incorrect email or password', statusCode: 401 } }) });
  await router.goto(Route.login());
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  await expect.element(app.auth.text('Incorrect email or password')).toBeVisible();
  expect(router.url.pathname).toBe(Route.login());
});

test('sends a first login to change password', async ({ data, router, render, settle, api, app }) => {
  Object.assign(data.user, { isAdmin: false, shouldChangePassword: true });
  await router.goto(Route.login());
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  expect(router.url.pathname).toBe(Route.changePassword());
});

test('sends a user who is not onboarded to onboarding', async ({ data, router, render, settle, api, app }) => {
  data.isOnboarded = false;
  await router.goto(Route.login());
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  expect(router.url.pathname).toBe(Route.onboarding());
});

test('sends an admin to server onboarding', async ({ data, router, render, settle, api, app }) => {
  data.serverConfig.isOnboarded = false;
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
  await router.goto(Route.login());
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  expect(router.url.pathname).toBe(Route.onboarding());
});

test('redirects to registration when the server is not initialized', async ({ data, router, render }) => {
  data.serverConfig.isInitialized = false;
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
  await router.goto(Route.login());

  await expect(render(Page, load)).rejects.toThrow(`redirected to ${Route.register()}`);
});

test('redirects an authenticated user to the continue url', async ({ router, render }) => {
  await authManager.load();
  await router.goto(Route.login({ continue: '/albums' }));

  await expect(render(Page, load)).rejects.toThrow(`redirected to ${Route.albums()}`);
});

test('redirects an authenticated admin to a pending step and retains the destination', async ({
  data,
  router,
  render,
}) => {
  data.adminOnboardingSteps = ['backup'];
  await authManager.load();
  await router.goto(Route.login({ continue: '/albums?view=grid' }));

  await expect(render(Page, load)).rejects.toThrow(
    'redirected to /auth/onboarding?step=backup&continue=%2Falbums%3Fview%3Dgrid',
  );
});

test('routes an onboarded admin after password login', async ({ data, router, render, settle, app, api }) => {
  data.adminOnboardingSteps = ['backup'];
  await router.goto(Route.login({ continue: '/albums' }));
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  expect(api.getMyAdminOnboarding).toHaveBeenCalled();
  expect(router.url.searchParams.get('step')).toBe('backup');
  expect(router.url.search).toBe('?step=backup&continue=%2Falbums');
});

test('routes an onboarded admin after passkey login', async ({ data, router, render, settle, app, api }) => {
  const supported = vi.mocked(browserSupportsWebAuthn).mockReturnValue(true);
  const start = vi.mocked(startAuthentication).mockResolvedValue({
    id: 'credential',
    rawId: 'credential',
    type: 'public-key',
    response: { authenticatorData: '', clientDataJSON: '', signature: '' },
    clientExtensionResults: {},
  });
  data.publicConfig.passkey.enabled = true;
  data.adminOnboardingSteps = ['backup'];
  api.on({
    startAuthentication: () => ({ status: 201, json: { challenge: 'challenge' } }),
    finishAuthentication: () => ({ status: 201, json: data.loginResponse() }),
  });
  await queryClient.refetchQueries({ queryKey: getPublicConfigQuery().queryKey, exact: true });

  try {
    await router.goto(Route.login());
    await render(Page, load);
    await app.auth.button('login_with_passkey').click();
    await settle();

    expect(api.startAuthentication).toHaveBeenCalled();
    expect(api.finishAuthentication).toHaveBeenCalled();
    expect(router.url.searchParams.get('step')).toBe('backup');
  } finally {
    supported.mockRestore();
    start.mockRestore();
  }
});

test('falls back to server setup on an older server', async ({ api, data, router, render, settle, app }) => {
  api.on({ getMyAdminOnboarding: () => ({ status: 404, json: { message: 'Not found', statusCode: 404 } }) });
  data.serverConfig.isOnboarded = false;
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
  await router.goto(Route.login());
  await render(Page, load);

  await submitLogin(app);
  await settle();

  expect(api.login).toHaveBeenCalledWith({ body: credentials });
  expect(api.getMyAdminOnboarding).toHaveBeenCalled();
  expect(router.url.pathname).toBe(Route.onboarding());
});

test('finishes an OAuth login from the callback url', async ({ data, router, render, settle, api }) => {
  data.publicConfig.oauth.enabled = true;
  await queryClient.refetchQueries({ queryKey: getPublicConfigQuery().queryKey, exact: true });
  const path = location.pathname;
  history.replaceState({}, '', '?code=oauth-code&state=oauth-state');

  try {
    await router.goto(Route.login());
    await render(Page, load);
    await settle();

    expect(api.finishOAuth).toHaveBeenCalledWith({ body: { url: location.href } });
    expect(router.url.pathname).toBe(Route.photos());
  } finally {
    history.replaceState({}, '', path);
  }
});

test('routes an onboarded admin after OAuth and retains the pre-login destination', async ({
  data,
  router,
  render,
  settle,
  api,
}) => {
  data.publicConfig.oauth.enabled = true;
  data.adminOnboardingSteps = ['backup'];
  await queryClient.refetchQueries({ queryKey: getPublicConfigQuery().queryKey, exact: true });
  const path = location.pathname;
  sessionStorage.setItem('oauth-continue', '/albums');
  history.replaceState({}, '', '?code=oauth-code&state=oauth-state');

  try {
    await router.goto(Route.login());
    await render(Page, load);
    await settle();

    expect(api.finishOAuth).toHaveBeenCalled();
    expect(router.url.searchParams.get('step')).toBe('backup');
    expect(router.url.search).toBe('?step=backup&continue=%2Falbums');
    expect(sessionStorage.getItem('oauth-continue')).toBeNull();
  } finally {
    sessionStorage.removeItem('oauth-continue');
    history.replaceState({}, '', path);
  }
});

test('shows an error when the OAuth login cannot start', async ({ data, router, render, settle, api, app, logger }) => {
  data.publicConfig.oauth.enabled = true;
  await queryClient.refetchQueries({ queryKey: getPublicConfigQuery().queryKey, exact: true });
  api.on({ startOAuth: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }) });
  await router.goto(Route.login());
  await render(Page, load);

  await app.auth.button(data.publicConfig.oauth.buttonText).click();
  await settle();

  expect(api.startOAuth).toHaveBeenCalled();
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
  await expect.element(app.auth.text('errors.unable_to_login_with_oauth')).toBeVisible();
  expect(router.url.pathname).toBe(Route.login());
});

test('shows the error when the OAuth callback fails', async ({ data, router, render, settle, api, app }) => {
  data.publicConfig.oauth.enabled = true;
  await queryClient.refetchQueries({ queryKey: getPublicConfigQuery().queryKey, exact: true });
  api.on({ finishOAuth: () => ({ status: 401, json: { message: 'Invalid OAuth state', statusCode: 401 } }) });
  const path = location.pathname;
  history.replaceState({}, '', '?code=oauth-code&state=oauth-state');

  try {
    await router.goto(Route.login());
    await render(Page, load);
    await settle();

    expect(api.finishOAuth).toHaveBeenCalled();
    await expect.element(app.auth.text('Invalid OAuth state')).toBeVisible();
    expect(router.url.pathname).toBe(Route.login());
  } finally {
    history.replaceState({}, '', path);
  }
});
