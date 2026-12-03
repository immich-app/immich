import { acknowledgeAdminOnboardingStep, getMyAdminOnboarding, setUserOnboarding } from '@immich/sdk';
import { expect, test } from '@playwright/test';
import { asBearerAuth, utils } from 'src/utils.js';

test.describe('Registration', () => {
  test.beforeAll(() => {
    utils.initSdk();
  });

  test.beforeEach(async () => {
    await utils.resetDatabase();
  });

  test('resumes a pending admin step once for an onboarded admin', async ({ baseURL, browser, context, page }) => {
    const shippedAfterSetup = process.env.PLAYWRIGHT_NEW_ADMIN_STEP === 'backup';
    const admin = await utils.adminSetup({ onboarding: shippedAfterSetup });
    const headers = asBearerAuth(admin.accessToken);
    await setUserOnboarding({ onboardingDto: { isOnboarded: true } }, { headers });

    if (!shippedAfterSetup) {
      for (const stepId of ['server_privacy', 'storage_template']) {
        await acknowledgeAdminOnboardingStep({ adminOnboardingStepDto: { stepId } }, { headers });
      }
    }
    await expect(getMyAdminOnboarding({ headers })).resolves.toEqual({ pendingSteps: ['backup'] });
    await utils.setAuthCookies(context, admin.accessToken);

    await page.goto('/albums');
    await expect(page).toHaveURL(/\/auth\/onboarding/);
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

    if (shippedAfterSetup) {
      const other = await utils.userSetup(admin.accessToken, {
        email: 'second-admin@immich.app',
        name: 'Second Admin',
        password: 'password',
        isAdmin: true,
      });
      await setUserOnboarding({ onboardingDto: { isOnboarded: true } }, { headers: asBearerAuth(other.accessToken) });
      const otherContext = await browser.newContext({ baseURL });
      try {
        await utils.setAuthCookies(otherContext, other.accessToken);
        const otherPage = await otherContext.newPage();
        await otherPage.goto('/albums');
        await expect(otherPage).toHaveURL(/\/auth\/onboarding\?step=backup/);
        await expect(otherPage.getByText('Backups', { exact: true })).toBeVisible();
      } finally {
        await otherContext.close();
      }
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
