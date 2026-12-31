<script lang="ts">
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import AuthDisableLoginConfirmModal from '#lib/modals/AuthDisableLoginConfirmModal.svelte';
  import { unlinkAllOAuthAccountsAdminMutation } from '#lib/queries/auth-admin.query.ts';
  import { createPreloadedQuery, executeMutation } from '#lib/queries/client.ts';
  import { createAdminConfigField, getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { ByteUnit, convertFromBytes } from '#lib/utils/byte-units.ts';
  import { OAuthTokenEndpointAuthMethod } from '@immich/sdk';
  import { Button, IconButton, Link, Text, modalManager } from '@immich/ui';
  import { mdiPlus, mdiRestart, mdiTrashCanOutline } from '@mdi/js';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';
  import SettingSelect from './SettingSelect.svelte';

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));

  const additionalDomainsField = createAdminConfigField(() => 'passkey.additionalDomains');
  const additionalDomainsDisabled = $derived(!configToEdit.passkey.enabled || additionalDomainsField.isLocked);

  const quotaInGB = $derived(
    typeof configToEdit.oauth.defaultStorageQuota === 'number'
      ? convertFromBytes(configToEdit.oauth.defaultStorageQuota * 2 ** 30, ByteUnit.GB)
      : null,
  );

  const handleToggleOverride = () => {
    // click runs before bind
    const previouslyEnabled = configToEdit.oauth.mobileOverrideEnabled;
    if (!previouslyEnabled && !configToEdit.oauth.mobileRedirectUri) {
      configToEdit.oauth.mobileRedirectUri = location.origin + '/api/oauth/mobile-redirect';
    }
  };

  const onBeforeSave = async () => {
    const allMethodsDisabled =
      !configToEdit.oauth.enabled && !configToEdit.passkey.enabled && !configToEdit.passwordLogin.enabled;

    if (allMethodsDisabled) {
      const confirmed = await modalManager.show(AuthDisableLoginConfirmModal);
      if (!confirmed) {
        return false;
      }
    }

    return true;
  };

  const handleUnlinkAllOAuthAccounts = () =>
    executeMutation(unlinkAllOAuthAccountsAdminMutation, [], {
      confirm: {
        icon: mdiRestart,
        title: $t('admin.unlink_all_oauth_accounts'),
        prompt: $t('admin.unlink_all_oauth_accounts_prompt'),
        confirmColor: 'danger',
      },
    });
</script>

<div>
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" onsubmit={(e) => e.preventDefault()}>
      <div class="ms-4 mt-4 flex flex-col">
        <SettingAccordion
          key="oauth"
          title={$t('admin.oauth_settings')}
          subtitle={$t('admin.oauth_settings_description')}
        >
          <div class="ms-4 mt-4 flex flex-col gap-4">
            <Text size="small">
              <FormatMessage key="admin.oauth_settings_more_details">
                {#snippet children({ message })}
                  <Link href="https://docs.immich.app/administration/oauth">{message}</Link>
                {/snippet}
              </FormatMessage>
            </Text>

            <SettingSwitch
              title={$t('admin.oauth_enable_description')}
              key="oauth.enabled"
              bind:checked={configToEdit.oauth.enabled}
            />

            {#if configToEdit.oauth.enabled}
              <hr />

              <div class="flex items-center justify-between gap-2">
                <Text size="small">{$t('admin.unlink_all_oauth_accounts_description')}</Text>
                <Button size="small" onclick={handleUnlinkAllOAuthAccounts}>
                  {$t('admin.unlink_all_oauth_accounts')}
                </Button>
              </div>

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="issuer_url"
                key="oauth.issuerUrl"
                bind:value={configToEdit.oauth.issuerUrl}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.issuerUrl !== config.oauth.issuerUrl}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="client_id"
                key="oauth.clientId"
                bind:value={configToEdit.oauth.clientId}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.clientId !== config.oauth.clientId}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="client_secret"
                description={$t('admin.oauth_client_secret_description')}
                key="oauth.clientSecret"
                bind:value={configToEdit.oauth.clientSecret}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.clientSecret !== config.oauth.clientSecret}
              />

              {#if configToEdit.oauth.clientSecret}
                <SettingSelect
                  label="token_endpoint_auth_method"
                  key="oauth.tokenEndpointAuthMethod"
                  bind:value={configToEdit.oauth.tokenEndpointAuthMethod}
                  disabled={!configToEdit.oauth.enabled || !configToEdit.oauth.clientSecret}
                  isEdited={configToEdit.oauth.tokenEndpointAuthMethod !== config.oauth.tokenEndpointAuthMethod}
                  options={[
                    { value: OAuthTokenEndpointAuthMethod.ClientSecretPost, text: 'client_secret_post' },
                    { value: OAuthTokenEndpointAuthMethod.ClientSecretBasic, text: 'client_secret_basic' },
                  ]}
                  name="tokenEndpointAuthMethod"
                />
              {/if}

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="scope"
                key="oauth.scope"
                bind:value={configToEdit.oauth.scope}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.scope !== config.oauth.scope}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="id_token_signed_response_alg"
                key="oauth.signingAlgorithm"
                bind:value={configToEdit.oauth.signingAlgorithm}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.signingAlgorithm !== config.oauth.signingAlgorithm}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="userinfo_signed_response_alg"
                key="oauth.profileSigningAlgorithm"
                bind:value={configToEdit.oauth.profileSigningAlgorithm}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.profileSigningAlgorithm !== config.oauth.profileSigningAlgorithm}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="prompt"
                description={$t('admin.oauth_prompt_description')}
                key="oauth.prompt"
                bind:value={configToEdit.oauth.prompt}
                required={false}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.prompt !== config.oauth.prompt}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label="end_session_endpoint"
                description={$t('admin.oauth_end_session_url_description')}
                key="oauth.endSessionEndpoint"
                bind:value={configToEdit.oauth.endSessionEndpoint}
                required={false}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.endSessionEndpoint !== config.oauth.endSessionEndpoint}
              />

              <SettingInputField
                inputType={SettingInputFieldType.NUMBER}
                label={$t('admin.oauth_timeout')}
                description={$t('admin.oauth_timeout_description')}
                required={true}
                key="oauth.timeout"
                bind:value={configToEdit.oauth.timeout}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.timeout !== config.oauth.timeout}
              />

              <SettingSwitch
                title={$t('admin.oauth_allow_insecure_requests')}
                subtitle={$t('admin.oauth_allow_insecure_requests_description')}
                key="oauth.allowInsecureRequests"
                bind:checked={configToEdit.oauth.allowInsecureRequests}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.allowInsecureRequests !== config.oauth.allowInsecureRequests}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label={$t('admin.oauth_storage_label_claim')}
                description={$t('admin.oauth_storage_label_claim_description')}
                key="oauth.storageLabelClaim"
                bind:value={configToEdit.oauth.storageLabelClaim}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.storageLabelClaim !== config.oauth.storageLabelClaim}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label={$t('admin.oauth_role_claim')}
                description={$t('admin.oauth_role_claim_description')}
                key="oauth.roleClaim"
                bind:value={configToEdit.oauth.roleClaim}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.roleClaim !== config.oauth.roleClaim}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label={$t('admin.oauth_storage_quota_claim')}
                description={$t('admin.oauth_storage_quota_claim_description')}
                key="oauth.storageQuotaClaim"
                bind:value={configToEdit.oauth.storageQuotaClaim}
                required={true}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.storageQuotaClaim !== config.oauth.storageQuotaClaim}
              />

              <SettingInputField
                inputType={SettingInputFieldType.NUMBER}
                label={$t('admin.oauth_storage_quota_default')}
                description={$t('admin.oauth_storage_quota_default_description')}
                key="oauth.defaultStorageQuota"
                bind:value={configToEdit.oauth.defaultStorageQuota}
                required={false}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.defaultStorageQuota !== config.oauth.defaultStorageQuota}
              >
                {#snippet trailingSnippet()}
                  {#if quotaInGB !== null}
                    <Text size="small" color="muted" class="whitespace-nowrap">
                      {quotaInGB.toLocaleString($locale, { maximumFractionDigits: 2 })}
                      {ByteUnit.GB}
                    </Text>
                  {/if}
                {/snippet}
              </SettingInputField>

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label={$t('admin.oauth_button_text')}
                key="oauth.buttonText"
                bind:value={configToEdit.oauth.buttonText}
                required={false}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.buttonText !== config.oauth.buttonText}
              />

              <SettingInputField
                inputType={SettingInputFieldType.TEXT}
                label={$t('admin.oauth_account_management_url')}
                description={$t('admin.oauth_account_management_url_description')}
                key="oauth.accountManagementUrl"
                bind:value={configToEdit.oauth.accountManagementUrl}
                required={false}
                disabled={!configToEdit.oauth.enabled}
                isEdited={configToEdit.oauth.accountManagementUrl !== config.oauth.accountManagementUrl}
              />

              <SettingSwitch
                title={$t('admin.oauth_auto_register')}
                subtitle={$t('admin.oauth_auto_register_description')}
                key="oauth.autoRegister"
                bind:checked={configToEdit.oauth.autoRegister}
                disabled={!configToEdit.oauth.enabled}
              />

              <SettingSwitch
                title={$t('admin.oauth_auto_launch')}
                subtitle={$t('admin.oauth_auto_launch_description')}
                disabled={!configToEdit.oauth.enabled}
                key="oauth.autoLaunch"
                bind:checked={configToEdit.oauth.autoLaunch}
              />

              <SettingSwitch
                title={$t('admin.oauth_mobile_redirect_uri_override')}
                subtitle={$t('admin.oauth_mobile_redirect_uri_override_description', {
                  values: { callback: 'app.immich:///oauth-callback' },
                })}
                disabled={!configToEdit.oauth.enabled}
                onToggle={() => handleToggleOverride()}
                key="oauth.mobileOverrideEnabled"
                bind:checked={configToEdit.oauth.mobileOverrideEnabled}
              />

              {#if configToEdit.oauth.mobileOverrideEnabled}
                <SettingInputField
                  inputType={SettingInputFieldType.TEXT}
                  label={$t('admin.oauth_mobile_redirect_uri')}
                  key="oauth.mobileRedirectUri"
                  bind:value={configToEdit.oauth.mobileRedirectUri}
                  required={true}
                  disabled={!configToEdit.oauth.enabled}
                  isEdited={configToEdit.oauth.mobileRedirectUri !== config.oauth.mobileRedirectUri}
                />
              {/if}
            {/if}
          </div>
        </SettingAccordion>

        <SettingAccordion
          key="passkey"
          title={$t('admin.passkey_settings')}
          subtitle={$t('admin.passkey_settings_description')}
        >
          <div class="ms-4 mt-4 flex flex-col gap-4">
            <SettingSwitch
              title={$t('admin.passkey_enable_description')}
              key="passkey.enabled"
              bind:checked={configToEdit.passkey.enabled}
            />

            <hr />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              label={$t('admin.passkey_domain')}
              description={$t('admin.passkey_domain_description')}
              placeholder="https://"
              key="passkey.domain"
              bind:value={
                () => configToEdit.passkey.domain ?? '', (value) => (configToEdit.passkey.domain = value || null)
              }
              required={false}
              disabled={!configToEdit.passkey.enabled}
              isEdited={configToEdit.passkey.domain !== config.passkey.domain}
            />

            <div class="flex flex-col gap-2">
              {#each configToEdit.passkey.additionalDomains as _, i (i)}
                <SettingInputField
                  inputType={SettingInputFieldType.TEXT}
                  label={i === 0 ? $t('admin.passkey_additional_domains') : undefined}
                  description={i === 0 ? $t('admin.passkey_additional_domains_description') : undefined}
                  title={$t('admin.passkey_additional_domains')}
                  bind:value={configToEdit.passkey.additionalDomains[i]}
                  disabled={additionalDomainsDisabled}
                >
                  {#snippet trailingSnippet()}
                    <IconButton
                      aria-label={$t('remove')}
                      disabled={additionalDomainsDisabled}
                      onclick={() => configToEdit.passkey.additionalDomains.splice(i, 1)}
                      icon={mdiTrashCanOutline}
                      color="danger"
                    />
                  {/snippet}
                </SettingInputField>
              {/each}
              <SettingSourceHint field={additionalDomainsField.field} />
            </div>

            <div class="flex justify-end">
              <Button
                class="mb-2"
                size="small"
                shape="round"
                leadingIcon={mdiPlus}
                onclick={() => void configToEdit.passkey.additionalDomains.push('')}
                disabled={additionalDomainsDisabled}
              >
                {$t('add_url')}
              </Button>
            </div>
          </div>
        </SettingAccordion>

        <SettingAccordion
          key="password"
          title={$t('admin.password_settings')}
          subtitle={$t('admin.password_settings_description')}
        >
          <div class="ms-4 mt-4 flex flex-col gap-4">
            <div class="ms-4 mt-4 flex flex-col">
              <SettingSwitch
                title={$t('admin.password_enable_description')}
                key="passwordLogin.enabled"
                bind:checked={configToEdit.passwordLogin.enabled}
              />
            </div>
          </div>
        </SettingAccordion>

        <SystemConfigButtonRow bind:configToEdit keys={['passkey', 'passwordLogin', 'oauth']} {onBeforeSave} />
      </div>
    </form>
  </div>
</div>
