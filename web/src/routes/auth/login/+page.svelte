<script lang="ts">
  import AuthPageLayout from '#lib/components/layouts/AuthPageLayout.svelte';
  import { eventManager } from '#lib/managers/event-manager.svelte.ts';
  import { loginMutation } from '#lib/queries/auth.query.ts';
  import { MutationCancelledError, createMutation, createPreloadedQuery } from '#lib/queries/client.ts';
  import { getPublicConfigQuery } from '#lib/queries/config-public.query.ts';
  import { finishOAuthMutation } from '#lib/queries/oauth.query.ts';
  import { loginWithPasskeyMutation } from '#lib/queries/passkey.query.ts';
  import { Route } from '#lib/route.ts';
  import { oauth } from '#lib/utils.ts';
  import { getServerErrorMessage, handleError } from '#lib/utils/handle-error.ts';
  import { getAdminOnboardingRoute, getOnboardingContinue, onboardingRoute } from '#lib/utils/onboarding.ts';
  import type { LoginResponseDto } from '@immich/sdk';
  import { Alert, Button, Field, Input, PasswordInput, Stack } from '@immich/ui';
  import { mdiShieldKeyOutline } from '@mdi/js';
  import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
  import { onMount } from 'svelte';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';
  import type { PageData } from './$types';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  let email = $state('');
  let password = $state('');
  let oauthError = $state('');
  let oauthLoading = $state(true);

  const publicConfigQuery = createPreloadedQuery(getPublicConfigQuery);
  const publicConfig = $derived(publicConfigQuery.data);
  const oauthContinueKey = 'oauth-continue';

  const passkeySupported = browserSupportsWebAuthn();
  const passkeyEnabled = $derived(publicConfig.passkey.enabled && passkeySupported);

  const passwordLogin = createMutation(() => ({ ...loginMutation(), onSuccess: (user) => onLogin(user) }));
  const loading = $derived(passwordLogin.isPending || passwordLogin.isSuccess);
  const errorMessage = $derived(
    passwordLogin.error ? getServerErrorMessage(passwordLogin.error) || $t('errors.incorrect_email_or_password') : '',
  );

  const oauthLogin = createMutation(() => ({
    ...finishOAuthMutation(),
    onSuccess: (user) => {
      const destination = sessionStorage.getItem(oauthContinueKey);
      sessionStorage.removeItem(oauthContinueKey);
      return onLogin(user, {
        destination: getOnboardingContinue(Route.continue(destination ?? data.continueUrl, Route.photos())),
        checkPassword: false,
      });
    },
    onError: (error) => {
      oauthError = getServerErrorMessage(error) || $t('errors.unable_to_complete_oauth_login');
      oauthLoading = false;
    },
  }));

  const passkeyLogin = createMutation(() => ({ ...loginWithPasskeyMutation(), onSuccess: (user) => onLogin(user) }));
  const passkeyLoading = $derived(passkeyLogin.isPending || passkeyLogin.isSuccess);
  const passkeyError = $derived(
    passkeyLogin.error && !(passkeyLogin.error instanceof MutationCancelledError)
      ? getServerErrorMessage(passkeyLogin.error) || $t('errors.something_went_wrong')
      : '',
  );

  const onLogin = async (user: LoginResponseDto, { destination = data.continueUrl, checkPassword = true } = {}) => {
    if (checkPassword && !user.isAdmin && user.shouldChangePassword && publicConfig.passwordLogin.enabled) {
      await goto(Route.changePassword());
      return;
    }

    const adminOnboardingUrl = user.isAdmin ? await getAdminOnboardingRoute(destination, user.isOnboarded) : undefined;
    const onboardingUrl = user.isOnboarded ? adminOnboardingUrl : onboardingRoute(destination);
    await goto(onboardingUrl ?? destination, { refreshAll: true });
    if (!onboardingUrl) {
      eventManager.emit('AuthLogin', user);
    }
  };

  const authorizeOAuth = () => {
    sessionStorage.setItem(oauthContinueKey, data.continueUrl);
    return oauth.authorize(location);
  };

  onMount(async () => {
    if (!publicConfig.oauth.enabled) {
      oauthLoading = false;
      return;
    }

    if (oauth.isCallback(location)) {
      oauthLogin.mutate([{ oAuthCallbackDto: { url: location.href } }]);
      return;
    }

    try {
      if (
        (publicConfig.oauth.autoLaunch && !oauth.isAutoLaunchDisabled(location)) ||
        oauth.isAutoLaunchEnabled(location)
      ) {
        const continueUrl = data.continueUrl === Route.photos() ? undefined : data.continueUrl;
        await goto(Route.login({ autoLaunch: 0, continue: continueUrl }), {
          replaceState: true,
        });
        await authorizeOAuth();
        return;
      }
    } catch (error) {
      handleError(error, $t('errors.unable_to_connect'));
    }

    oauthLoading = false;
  });

  const handleOAuthLogin = async () => {
    oauthLoading = true;
    oauthError = '';
    const response = await authorizeOAuth();
    if (!response) {
      oauthLoading = false;
      oauthError = $t('errors.unable_to_login_with_oauth');
    }
  };

  const onsubmit = (event: Event) => {
    event.preventDefault();
    passwordLogin.mutate([{ loginCredentialDto: { email, password } }]);
  };
</script>

{#snippet divider()}
  <div class="my-4 inline-flex w-full items-center justify-center">
    <hr class="my-4 h-px w-3/4 border-0 bg-gray-200 dark:bg-gray-600" />
    <span
      class="absolute inset-s-1/2 -translate-x-1/2 bg-gray-50 px-3 font-medium text-gray-900 uppercase dark:bg-neutral-900 dark:text-white"
    >
      {$t('or')}
    </span>
  </div>
{/snippet}

<AuthPageLayout title={data.meta.title}>
  <Stack gap={4}>
    {#if publicConfig.server.loginPageMessage}
      <Alert color="primary" class="mb-6">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html publicConfig.server.loginPageMessage}
      </Alert>
    {/if}

    {#if !oauthLoading && publicConfig.passwordLogin.enabled}
      <form {onsubmit} class="flex flex-col gap-4">
        {#if errorMessage}
          <Alert color="danger" title={errorMessage} closable />
        {/if}

        <Field label={$t('email')} required="indicator">
          <Input id="email" name="email" type="email" autocomplete="email" bind:value={email} />
        </Field>

        <Field label={$t('password')} required="indicator">
          <PasswordInput id="password" bind:value={password} autocomplete="current-password" />
        </Field>

        <Button type="submit" size="large" shape="round" fullWidth {loading} class="mt-6">{$t('to_login')}</Button>
      </form>
    {/if}

    {#if !oauthLoading && passkeyEnabled}
      {#if publicConfig.passwordLogin.enabled}
        {@render divider()}
      {/if}
      {#if passkeyError}
        <Alert color="danger" title={passkeyError} closable />
      {/if}
      <Button
        shape="round"
        leadingIcon={mdiShieldKeyOutline}
        loading={passkeyLoading}
        disabled={loading || passkeyLoading}
        size="large"
        fullWidth
        color={publicConfig.passwordLogin.enabled ? 'secondary' : 'primary'}
        onclick={() => passkeyLogin.mutate()}
      >
        {$t('login_with_passkey')}
      </Button>
    {/if}

    {#if publicConfig.oauth.enabled}
      {#if publicConfig.passwordLogin.enabled || passkeyEnabled}
        {@render divider()}
      {/if}
      {#if oauthError}
        <Alert color="danger" title={oauthError} closable />
      {/if}
      <Button
        shape="round"
        loading={loading || oauthLoading}
        disabled={loading || oauthLoading}
        size="large"
        fullWidth
        color={publicConfig.passwordLogin.enabled ? 'secondary' : 'primary'}
        onclick={handleOAuthLogin}
      >
        {publicConfig.oauth.buttonText}
      </Button>
    {/if}

    {#if !publicConfig.passwordLogin.enabled && !passkeyEnabled && !publicConfig.oauth.enabled}
      <Alert color="warning" title={$t('login_has_been_disabled')} />
    {/if}
  </Stack>
</AuthPageLayout>
