import { Route } from '#lib/route.ts';
import { getOnboardingContinue, getOnboardingSteps, getPendingAdminSteps } from '#lib/utils/onboarding.ts';
import { describe, expect, it } from 'vitest';

describe('onboarding step order', () => {
  it('interleaves the original setup and personal screens and appends shipped steps', () => {
    expect(getOnboardingSteps(false, ['server_privacy', 'storage_template', 'backup', 'synthetic_step'])).toEqual([
      'hello',
      'theme',
      'language',
      'server_privacy',
      'user_privacy',
      'storage_template',
      'backup',
      'mobile_app',
      'synthetic_step',
    ]);
  });

  it('preserves registry order for new steps and omits completed personal onboarding', () => {
    expect(getOnboardingSteps(true, ['second', 'first'])).toEqual(['second', 'first']);
  });

  it('ignores pending steps this client cannot render', () => {
    expect(getPendingAdminSteps({ pendingSteps: ['unknown', 'synthetic_step'] }, true, ['synthetic_step'])).toEqual([
      'synthetic_step',
    ]);
  });

  it('shows the geocoder step between Backups and Mobile App', () => {
    const pending = getPendingAdminSteps(
      { pendingSteps: ['server_privacy', 'storage_template', 'backup', 'geocoder'] },
      false,
    );
    expect(getOnboardingSteps(false, pending).slice(-3)).toEqual(['backup', 'geocoder', 'mobile_app']);
    expect(getOnboardingSteps(true, getPendingAdminSteps({ pendingSteps: ['geocoder'] }, true))).toEqual(['geocoder']);
  });

  it('uses the legacy flow for an unconfigured older server', () => {
    expect(getPendingAdminSteps(null, false)).toEqual(['server_privacy', 'storage_template', 'backup']);
    expect(getPendingAdminSteps(null, true)).toEqual([]);
  });
});

describe('continuing after onboarding', () => {
  it('keeps a local path, query and fragment', () => {
    expect(getOnboardingContinue(Route.continue('/albums?view=grid#cover', Route.photos()))).toBe(
      '/albums?view=grid#cover',
    );
  });

  it.each([
    '//example.com/foo',
    '/auth/onboarding?step=backup',
    '/auth/login',
    'https://[',
    location.origin + '//example.com',
  ])('falls back for %s', (url) => {
    expect(getOnboardingContinue(Route.continue(url, Route.photos()))).toBe('/photos');
  });
});
