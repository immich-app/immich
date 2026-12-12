<script lang="ts">
  import { geocoderAdminOnboardingStepId } from '#lib/constants.ts';
  import { createMutation, createPreloadedQuery, createQuery, withoutErrorToast } from '#lib/queries/client.ts';
  import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
  import { updateAdminOnboardingMutation } from '#lib/queries/system-metadata.query.ts';
  import {
    getMyAdminOnboardingQuery,
    getUserOnboardingQuery,
    setUserOnboardingMutation,
    updateMyAdminOnboardingMutation,
  } from '#lib/queries/user.query.ts';
  import { getOnboardingSteps, getPendingAdminSteps, onboardingRoute } from '#lib/utils/onboarding.ts';
  import {
    mdiCellphoneArrowDownVariant,
    mdiCloudCheckOutline,
    mdiHarddisk,
    mdiIncognito,
    mdiMapMarkerOutline,
    mdiThemeLightDark,
    mdiTranslate,
  } from '@mdi/js';
  import type { MutationMeta } from '@tanstack/svelte-query';
  import type { Component, Snippet } from 'svelte';
  import { t, type Translations } from 'svelte-i18n';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { PageData } from './$types';
  import GeocoderDownloadChip from './GeocoderDownloadChip.svelte';
  import OnboardingBackup from './OnboardingBackup.svelte';
  import OnboardingCard from './OnboardingCard.svelte';
  import OnboardingGeocoder from './OnboardingGeocoder.svelte';
  import OnboardingHello from './OnboardingHello.svelte';
  import OnboardingLanguage from './OnboardingLanguage.svelte';
  import OnboardingMobileApp from './OnboardingMobileApp.svelte';
  import OnboardingServerPrivacy from './OnboardingServerPrivacy.svelte';
  import OnboardingStorageTemplate from './OnboardingStorageTemplate.svelte';
  import OnboardingTheme from './OnboardingTheme.svelte';
  import OnboardingUserPrivacy from './OnboardingUserPrivacy.svelte';

  let { data }: { data: PageData } = $props();

  type StepActions = {
    canSubmit?: () => boolean;
    notice?: () => Snippet | undefined;
    save?: () => Promise<unknown>;
    submit?: () => Promise<unknown>;
  };
  type Step = {
    component: Component<Record<string, never>, StepActions>;
    title?: Translations;
    icon?: string;
  };

  const stepDetails: Record<string, Step> = {
    hello: { component: OnboardingHello },
    theme: { component: OnboardingTheme, title: 'theme', icon: mdiThemeLightDark },
    language: { component: OnboardingLanguage, title: 'language', icon: mdiTranslate },
    server_privacy: { component: OnboardingServerPrivacy, title: 'server_privacy', icon: mdiIncognito },
    user_privacy: { component: OnboardingUserPrivacy, title: 'user_privacy', icon: mdiIncognito },
    storage_template: {
      component: OnboardingStorageTemplate,
      title: 'admin.storage_template_settings',
      icon: mdiHarddisk,
    },
    backup: { component: OnboardingBackup, title: 'admin.backup_onboarding_title', icon: mdiCloudCheckOutline },
    mobile_app: { component: OnboardingMobileApp, title: 'mobile_app', icon: mdiCellphoneArrowDownVariant },
    [geocoderAdminOnboardingStepId]: {
      component: OnboardingGeocoder,
      title: 'admin.geocoder_onboarding_title',
      icon: mdiMapMarkerOutline,
    },
  };

  const server = createPreloadedQuery(getServerConfigQuery);
  const user = createPreloadedQuery(getUserOnboardingQuery);
  const progress = createQuery(() => ({ ...getMyAdminOnboardingQuery(), enabled: data.isAdmin }));

  let saving = $state(false);
  let saveFailed = $state(false);
  let stepActions = $state<StepActions>();
  const pendingAdminSteps = $derived(
    data.isAdmin ? getPendingAdminSteps(progress.data ?? null, server.data.isOnboarded) : [],
  );
  const steps = $derived(getOnboardingSteps(user.data.isOnboarded, pendingAdminSteps, data.newServerGeocoding));
  const index = $derived(
    Math.max(
      0,
      steps.findIndex((id) => id === page.url.searchParams.get('step')),
    ),
  );
  const stepId = $derived(steps[index]);
  const step = $derived(stepId ? stepDetails[stepId] : undefined);
  const placeNames = $derived(stepId === geocoderAdminOnboardingStepId);
  // The place names step reports a failure beside its buttons, so a toast would say it twice.
  const reported = <T extends { meta?: MutationMeta }>(options: T) =>
    placeNames ? withoutErrorToast(options) : options;
  const updateProgress = createMutation(() => reported(updateMyAdminOnboardingMutation()));
  const finishServer = createMutation(() => reported(updateAdminOnboardingMutation()));
  const finishUser = createMutation(() => reported(setUserOnboardingMutation()));
  const upgrade = $derived(placeNames && server.data.isOnboarded);
  const StepComponent = $derived(step?.component);
  const previousStep = $derived(steps[index - 1]);
  const nextStep = $derived(steps[index + 1] ?? pendingAdminSteps.find((id) => id !== stepId));
  const needsServerSetup = $derived(data.isAdmin && !server.data.isOnboarded);
  const isAdminStep = $derived(stepId !== undefined && pendingAdminSteps.includes(stepId));

  const stepTitle = (id: string | undefined) => {
    const title = id && stepDetails[id]?.title;
    return title ? $t(title) : undefined;
  };

  $effect(() => {
    if (!saving && !stepId && !needsServerSetup && user.data.isOnboarded) {
      void goto(data.continueUrl, { replaceState: true });
    }
  });

  const navigate = async (action: 'previous' | 'next' | 'skip') => {
    const currentStep = stepId;
    const next = nextStep;
    const previous = previousStep;
    saving = true;
    saveFailed = false;
    try {
      if (action !== 'skip') {
        await stepActions?.save?.();
      }
      if (action === 'previous') {
        await goto(onboardingRoute(data.continueUrl, previous));
        return;
      }
      if (action === 'next') {
        await stepActions?.submit?.();
      }
      if (currentStep && pendingAdminSteps.includes(currentStep) && progress.data) {
        await updateProgress.mutateAsync([{ adminOnboardingProgressUpdateDto: { stepId: currentStep } }]);
      }
      if (!next && needsServerSetup) {
        await finishServer.mutateAsync([{ adminOnboardingUpdateDto: { isOnboarded: true } }]);
      }
      if (!user.data.isOnboarded && (currentStep === 'mobile_app' || !next)) {
        await finishUser.mutateAsync([{ onboardingDto: { isOnboarded: true } }]);
      }
      await goto(next ? onboardingRoute(data.continueUrl, next) : data.continueUrl, { replaceState: !next });
    } catch {
      saveFailed = true;
    } finally {
      saving = false;
    }
  };
</script>

<section id="onboarding-page" class="flex min-w-0 p-4 {placeNames ? 'h-dvh' : 'min-h-dvh'}">
  <div class="flex w-full flex-col">
    {#if steps.length > 1 && !upgrade}
      <div
        class="h-2 shrink-0 rounded-md bg-gray-300 dark:bg-gray-600"
        role="progressbar"
        aria-label={$t('setup_progress', { values: { step: index + 1, total: steps.length } })}
        aria-valuemin={1}
        aria-valuenow={index + 1}
        aria-valuemax={steps.length}
      >
        <div
          class="progress-bar h-2 rounded-md bg-primary transition-all duration-200 ease-out"
          style="width: {(index / steps.length) * 100}%"
        ></div>
      </div>
    {/if}
    {#if stepId === 'mobile_app' && data.isAdmin}<GeocoderDownloadChip />{/if}
    <div
      class="m-auto flex place-content-center place-items-center {placeNames
        ? 'min-h-0 w-full max-w-[1100px] grow py-2'
        : 'w-[min(100%,800px)] py-8'}"
    >
      <OnboardingCard
        title={upgrade ? $t('admin.geocoder_upgrade_title') : stepTitle(stepId)}
        {upgrade}
        icon={step?.icon}
        {placeNames}
        saveFailed={placeNames && saveFailed}
        notice={placeNames ? stepActions?.notice?.() : undefined}
        disabled={saving}
        nextDisabled={upgrade && !stepActions?.canSubmit?.()}
        onNext={() => navigate('next')}
        onSkip={!placeNames && isAdminStep && stepActions?.save ? () => navigate('skip') : undefined}
        onPrevious={() => navigate('previous')}
        previousTitle={upgrade ? undefined : stepTitle(previousStep)}
        nextTitle={upgrade ? undefined : stepTitle(nextStep)}
      >
        {#if StepComponent}
          {#key stepId}
            {#if placeNames}<OnboardingGeocoder bind:this={stepActions} disabled={saving} />{:else}<StepComponent
                bind:this={stepActions}
              />{/if}
          {/key}
        {/if}
      </OnboardingCard>
    </div>
  </div>
</section>
