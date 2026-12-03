import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { load as loadUserLayout } from './(user)/+layout.ts';
import { load as loadAdminLayout } from './admin/+layout.ts';

test('redirects a signed-in admin from the user layout and retains the path', async ({ data }) => {
  data.adminOnboardingSteps = ['backup'];
  const event = {
    url: new URL('/albums?view=grid#cover', location.origin),
    params: {},
    route: { id: '/(user)/albums' },
  };

  await expect(loadUserLayout(event as Parameters<typeof loadUserLayout>[0])).rejects.toMatchObject({
    status: 307,
    location: '/auth/onboarding?step=backup&continue=%2Falbums%3Fview%3Dgrid%23cover',
  });
});

test('redirects a signed-in admin from the admin layout', async ({ data }) => {
  data.adminOnboardingSteps = ['backup'];
  const event = { url: new URL('/admin/user-management', location.origin) };

  await expect(loadAdminLayout(event as Parameters<typeof loadAdminLayout>[0])).rejects.toMatchObject({
    status: 307,
    location: '/auth/onboarding?step=backup&continue=%2Fadmin%2Fuser-management',
  });
});

test('starts at the beginning for an admin with unfinished personal onboarding', async ({ data }) => {
  data.isOnboarded = false;
  data.adminOnboardingSteps = ['backup'];
  const event = { url: new URL('/admin/user-management', location.origin) };

  await expect(loadAdminLayout(event as Parameters<typeof loadAdminLayout>[0])).rejects.toMatchObject({
    status: 307,
    location: '/auth/onboarding?continue=%2Fadmin%2Fuser-management',
  });
});

test('leaves a public shared link reachable for an admin with pending steps', async ({ data, api }) => {
  data.adminOnboardingSteps = ['backup'];
  const event = {
    url: new URL('/share/key', location.origin),
    params: { key: 'key' },
    route: { id: '/(user)/share/[key]/[[photos=photos]]/[[assetId=id]]' },
  };

  await expect(loadUserLayout(event as Parameters<typeof loadUserLayout>[0])).resolves.toEqual({ asset: undefined });
  expect(api.getMyAdminOnboarding).not.toHaveBeenCalled();
});
