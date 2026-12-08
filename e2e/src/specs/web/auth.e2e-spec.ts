import {
  GeocoderPreset,
  getAdminConfig,
  getAdminOnboarding,
  getMyAdminOnboarding,
  setUserOnboarding,
  updateMyAdminOnboarding,
  updateUserAdmin,
} from '@immich/sdk';
import { expect, test } from '@playwright/test';
import { asBearerAuth, utils } from 'src/utils.js';

test.describe('Registration', () => {
  test.beforeAll(() => {
    utils.initSdk();
  });

  test.beforeEach(async () => {
    await utils.resetDatabase();
  });

  test('shows a newly shipped step once to each onboarded admin', async ({ baseURL, browser, context, page }) => {
    const admin = await utils.adminSetup({ onboarding: true, completeAdminSteps: false });
    const headers = asBearerAuth(admin.accessToken);
    await setUserOnboarding({ onboardingDto: { isOnboarded: true } }, { headers });
    await updateMyAdminOnboarding({ adminOnboardingProgressUpdateDto: { stepId: 'geocoder' } }, { headers });

    await expect(getAdminOnboarding({ headers })).resolves.toEqual({ isOnboarded: true });
    await expect(getMyAdminOnboarding({ headers })).resolves.toEqual({ pendingSteps: ['backup'] });
    await utils.setAuthCookies(context, admin.accessToken);

    await page.goto('/albums');
    await expect(page).toHaveURL('/auth/onboarding?step=backup&continue=%2Falbums');
    await expect(page.getByText('Backups', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Theme' })).toHaveCount(0);
    const secondTab = await context.newPage();
    await secondTab.goto('/albums');
    await expect(secondTab.getByText('Backups', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page).toHaveURL('/albums');
    await expect(secondTab).toHaveURL('/albums');
    await expect(getMyAdminOnboarding({ headers })).resolves.toEqual({ pendingSteps: [] });

    await page.goto('/admin/user-management');
    await expect(page).toHaveURL('/admin/user-management');
    await page.goto('/auth/onboarding?step=backup&continue=%2Falbums');
    await expect(page).toHaveURL('/albums');

    const other = await utils.userSetup(admin.accessToken, {
      email: 'second-admin@immich.app',
      name: 'Second Admin',
      password: 'password',
    });
    await setUserOnboarding({ onboardingDto: { isOnboarded: true } }, { headers: asBearerAuth(other.accessToken) });
    await updateUserAdmin({ id: other.userId, userAdminUpdateDto: { isAdmin: true } }, { headers });
    const otherContext = await browser.newContext({ baseURL });
    try {
      await utils.setAuthCookies(otherContext, other.accessToken);
      const otherPage = await otherContext.newPage();
      await otherPage.goto('/albums');
      await expect(otherPage).toHaveURL('/auth/onboarding?step=backup&continue=%2Falbums');
      await expect(otherPage.getByText('Backups', { exact: true })).toBeVisible();
    } finally {
      await otherContext.close();
    }
  });

  test('offers the place dataset step once to an onboarded admin', async ({ context, page }) => {
    const admin = await utils.adminSetup({ onboarding: true, completeAdminSteps: false });
    const headers = asBearerAuth(admin.accessToken);
    await setUserOnboarding({ onboardingDto: { isOnboarded: true } }, { headers });
    await updateMyAdminOnboarding({ adminOnboardingProgressUpdateDto: { stepId: 'backup' } }, { headers });
    const asset = await utils.createAsset(admin.accessToken);
    await utils.waitForQueueFinish(admin.accessToken, 'metadataExtraction');
    const db = await utils.connectDatabase();
    await db.query(
      'insert into asset_exif ("assetId", latitude, longitude, city) values ($1, 43.67, -79.41, $2) on conflict ("assetId") do update set latitude = excluded.latitude, longitude = excluded.longitude, city = excluded.city, "geocodeDatasetBuild" = null',
      [asset.id, 'Toronto'],
    );
    try {
      await expect(getMyAdminOnboarding({ headers })).resolves.toEqual({ pendingSteps: ['geocoder'] });
      await utils.setAuthCookies(context, admin.accessToken);

      await page.goto('/albums');
      await expect(page).toHaveURL('/auth/onboarding?step=geocoder&continue=%2Falbums');
      await expect(page.getByRole('heading', { name: 'Enhanced place names' })).toBeVisible();
      await expect(page.getByRole('radio', { name: /^Cities/ })).toBeChecked();
      await expect(page.getByText('Included', { exact: true })).toBeVisible();

      await page.getByRole('checkbox', { name: 'Look up existing photos again' }).click();
      const request = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && response.url().endsWith('/api/admin/geocoder/geocode-requests'),
      );
      await page.getByRole('button', { name: 'Done' }).click();
      const response = await request;
      expect(response.status()).toBe(201);
      expect(response.request().postDataJSON()).toMatchObject({ preset: GeocoderPreset.Cities });
      await expect(page).toHaveURL('/albums');
      await expect(getMyAdminOnboarding({ headers })).resolves.toEqual({ pendingSteps: [] });
      await expect(getAdminConfig({ headers })).resolves.toMatchObject({
        reverseGeocoding: { geocoder: { preset: GeocoderPreset.Cities } },
      });

      await page.goto('/auth/onboarding?step=geocoder&continue=%2Fphotos');
      await expect(page).toHaveURL('/photos');
    } finally {
      await utils.resetAdminConfig(admin.accessToken);
    }
  });

  test('admin registration', async ({ page }) => {
    // welcome
    await page.goto('/');
    await page.getByRole('link', { name: 'Getting Started' }).click();

    // register
    await expect(page).toHaveTitle(/Admin Registration/);
    await page.getByLabel('Admin Email').fill('admin@immich.app');
    await page.getByLabel('Admin Password', { exact: true }).fill('password');
    await page.getByLabel('Confirm Admin Password').fill('password');
    await page.getByLabel('Name').fill('Immich Admin');
    await page.getByRole('button', { name: 'Sign up' }).click();

    // login
    await expect(page).toHaveTitle(/Login/);
    await page.goto('/auth/login?autoLaunch=0');
    await page.getByLabel('Email').fill('admin@immich.app');
    await page.getByLabel('Password', { exact: true }).fill('password');
    await page.getByRole('button', { name: 'Login', exact: true }).click();

    // onboarding
    await expect(page).toHaveURL('/auth/onboarding');
    await page.getByRole('button', { name: 'Theme' }).click();
    await page.getByRole('button', { name: 'Language' }).click();
    await page.getByRole('button', { name: 'Server Privacy' }).click();
    await page.getByRole('button', { name: 'User Privacy' }).click();
    await page.getByRole('button', { name: 'Storage Template' }).click();
    await page.getByRole('button', { name: 'Backups' }).click();
    await page.getByRole('button', { name: 'Place names' }).click();
    await page.getByRole('button', { name: 'Mobile App' }).click();
    await page.getByRole('button', { name: 'Done' }).click();

    // success
    await expect(page).toHaveURL('/photos');
  });

  test('user registration', async ({ context, page }) => {
    const admin = await utils.adminSetup();
    await utils.setAuthCookies(context, admin.accessToken);

    // create user
    await page.goto('/admin/user-management');
    await expect(page).toHaveTitle(/User Management/);
    await page.getByRole('link', { name: 'Create user' }).click();
    await page.getByLabel('Email').fill('user@immich.cloud');
    await page.getByLabel('Password', { exact: true }).fill('password');
    await page.getByLabel('Confirm Password').fill('password');
    await page.getByLabel('Name').fill('Immich User');
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    // logout
    await context.clearCookies();

    // login
    await page.goto('/auth/login?autoLaunch=0');
    await page.getByLabel('Email').fill('user@immich.cloud');
    await page.getByLabel('Password').fill('password');
    await page.getByRole('button', { name: 'Login', exact: true }).click();

    // change password
    await expect(page.getByRole('heading')).toHaveText('Change Password');
    await expect(page).toHaveURL('/auth/change-password');
    await page.getByLabel('Password', { exact: true }).fill('password');
    await page.getByLabel('New Password').fill('new-password');
    await page.getByLabel('Confirm Password').fill('new-password');
    await page.getByRole('button', { name: 'Change password' }).click();

    // login with new password
    await expect(page).toHaveURL('/auth/login?autoLaunch=0');
    await page.getByLabel('Email').fill('user@immich.cloud');
    await page.getByLabel('Password').fill('new-password');
    await page.getByRole('button', { name: 'Login', exact: true }).click();

    // onboarding
    await expect(page).toHaveURL('/auth/onboarding');
    await page.getByRole('button', { name: 'Theme' }).click();
    await page.getByRole('button', { name: 'Language' }).click();
    await page.getByRole('button', { name: 'User Privacy' }).click();
    await page.getByRole('button', { name: 'Mobile App' }).click();
    await page.getByRole('button', { name: 'Done' }).click();

    // success
    await expect(page).toHaveURL(/\/photos/);
  });
});
