<script lang="ts">
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { createPreloadedQuery, executeMutation } from '#lib/queries/client.ts';
  import { getAdminConfigQuery, updateAdminConfigMutation } from '#lib/queries/config-admin.query.ts';
  import { sendTestAppriseAdminMutation, sendTestEmailAdminMutation } from '#lib/queries/notification-admin.query.ts';
  import { Button, toastManager } from '@immich/ui';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';
  import TemplateSettings from './TemplateSettings.svelte';

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));

  let isSending = $state(false);

  const handleSendTestEmail = () => {
    const { smtp } = configToEdit.notifications;
    isSending = true;
    return executeMutation(sendTestEmailAdminMutation, [{ adminConfigSmtpDto: { ...smtp, replyTo: smtp.from } }], {
      onSuccess: () => {
        toastManager.primary(
          $t('admin.notification_email_test_email_sent', { values: { email: authManager.user.email } }),
        );
        void executeMutation(updateAdminConfigMutation, { notifications: { ...config.notifications, smtp } });
      },
      onSettled: () => (isSending = false),
    });
  };

  let isSendingApprise = $state(false);

  const handleSendTestApprise = () => {
    isSendingApprise = true;
    return executeMutation(
      sendTestAppriseAdminMutation,
      [{ adminConfigAppriseDto: configToEdit.notifications.apprise }],
      {
        onSuccess: () => {
          toastManager.primary($t('admin.notification_apprise_test_sent'));
          void executeMutation(updateAdminConfigMutation, {
            notifications: { ...config.notifications, apprise: configToEdit.notifications.apprise },
          });
        },
        onSettled: () => (isSendingApprise = false),
      },
    );
  };
</script>

<div>
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" class="mt-4" onsubmit={(event) => event.preventDefault()}>
      <div class="flex flex-col gap-4">
        <SettingAccordion key="email" title={$t('email')} subtitle={$t('admin.notification_email_setting_description')}>
          <div class="ms-4 mt-4 flex flex-col gap-4">
            <SettingSwitch
              title={$t('admin.notification_enable_email_notifications')}
              key="notifications.smtp.enabled"
              bind:checked={configToEdit.notifications.smtp.enabled}
            />

            <hr />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              required
              label={$t('host')}
              description={$t('admin.notification_email_host_description')}
              disabled={!configToEdit.notifications.smtp.enabled}
              key="notifications.smtp.transport.host"
              bind:value={configToEdit.notifications.smtp.transport.host}
              isEdited={configToEdit.notifications.smtp.transport.host !== config.notifications.smtp.transport.host}
            />

            <SettingInputField
              inputType={SettingInputFieldType.NUMBER}
              required
              label={$t('port')}
              description={$t('admin.notification_email_port_description')}
              disabled={!configToEdit.notifications.smtp.enabled}
              key="notifications.smtp.transport.port"
              bind:value={configToEdit.notifications.smtp.transport.port}
              isEdited={configToEdit.notifications.smtp.transport.port !== config.notifications.smtp.transport.port}
            />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              label={$t('username')}
              description={$t('admin.notification_email_username_description')}
              disabled={!configToEdit.notifications.smtp.enabled}
              key="notifications.smtp.transport.username"
              bind:value={configToEdit.notifications.smtp.transport.username}
              isEdited={configToEdit.notifications.smtp.transport.username !==
                config.notifications.smtp.transport.username}
            />

            <SettingInputField
              inputType={SettingInputFieldType.PASSWORD}
              label={$t('password')}
              description={$t('admin.notification_email_password_description')}
              disabled={!configToEdit.notifications.smtp.enabled}
              key="notifications.smtp.transport.password"
              bind:value={configToEdit.notifications.smtp.transport.password}
              isEdited={configToEdit.notifications.smtp.transport.password !==
                config.notifications.smtp.transport.password}
            />

            <SettingSwitch
              title={$t('admin.notification_email_secure')}
              subtitle={$t('admin.notification_email_secure_description')}
              disabled={!configToEdit.notifications.smtp.enabled}
              key="notifications.smtp.transport.secure"
              bind:checked={configToEdit.notifications.smtp.transport.secure}
            />

            <SettingSwitch
              title={$t('admin.notification_email_ignore_certificate_errors')}
              subtitle={$t('admin.notification_email_ignore_certificate_errors_description')}
              disabled={!configToEdit.notifications.smtp.enabled}
              key="notifications.smtp.transport.ignoreCert"
              bind:checked={configToEdit.notifications.smtp.transport.ignoreCert}
            />

            <hr />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              required
              label={$t('admin.notification_email_from_address')}
              description={$t('admin.notification_email_from_address_description')}
              disabled={!configToEdit.notifications.smtp.enabled}
              key="notifications.smtp.from"
              bind:value={configToEdit.notifications.smtp.from}
              isEdited={configToEdit.notifications.smtp.from !== config.notifications.smtp.from}
            />

            <div class="flex place-items-center gap-2">
              <Button
                size="small"
                shape="round"
                loading={isSending}
                disabled={!configToEdit.notifications.smtp.enabled}
                onclick={handleSendTestEmail}
              >
                {$t('admin.notification_email_sent_test_email_button')}
              </Button>
            </div>
          </div>
        </SettingAccordion>

        <SettingAccordion
          key="apprise"
          title={$t('apprise')}
          subtitle={$t('admin.notification_apprise_setting_description')}
        >
          <div class="ms-4 mt-4 flex flex-col gap-4">
            <SettingSwitch
              title={$t('admin.notification_enable_apprise_notifications')}
              key="notifications.apprise.enabled"
              bind:checked={configToEdit.notifications.apprise.enabled}
            />

            <hr />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              required
              label={$t('url')}
              description={$t('admin.notification_apprise_url_description')}
              disabled={!configToEdit.notifications.apprise.enabled}
              key="notifications.apprise.url"
              bind:value={configToEdit.notifications.apprise.url}
              isEdited={configToEdit.notifications.apprise.url !== config.notifications.apprise.url}
            />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              label={$t('admin.notification_apprise_config_id')}
              description={$t('admin.notification_apprise_config_id_description')}
              disabled={!configToEdit.notifications.apprise.enabled}
              key="notifications.apprise.configId"
              bind:value={configToEdit.notifications.apprise.configId}
              isEdited={configToEdit.notifications.apprise.configId !== config.notifications.apprise.configId}
            />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              label={$t('username')}
              description={$t('admin.notification_apprise_username_description')}
              disabled={!configToEdit.notifications.apprise.enabled}
              key="notifications.apprise.username"
              bind:value={configToEdit.notifications.apprise.username}
              isEdited={configToEdit.notifications.apprise.username !== config.notifications.apprise.username}
            />

            <SettingInputField
              inputType={SettingInputFieldType.PASSWORD}
              label={$t('password')}
              description={$t('admin.notification_apprise_password_description')}
              disabled={!configToEdit.notifications.apprise.enabled}
              key="notifications.apprise.password"
              bind:value={configToEdit.notifications.apprise.password}
              isEdited={configToEdit.notifications.apprise.password !== config.notifications.apprise.password}
            />

            <SettingInputField
              inputType={SettingInputFieldType.NUMBER}
              required
              min={1}
              max={300}
              label={$t('admin.notification_apprise_timeout')}
              description={$t('admin.notification_apprise_timeout_description')}
              disabled={!configToEdit.notifications.apprise.enabled}
              key="notifications.apprise.timeout"
              bind:value={configToEdit.notifications.apprise.timeout}
              isEdited={configToEdit.notifications.apprise.timeout !== config.notifications.apprise.timeout}
            />

            <div class="flex place-items-center gap-2">
              <Button
                size="small"
                shape="round"
                loading={isSendingApprise}
                disabled={!configToEdit.notifications.apprise.enabled}
                onclick={handleSendTestApprise}
              >
                {$t('admin.notification_apprise_sent_test_button')}
              </Button>
            </div>
          </div>
        </SettingAccordion>
      </div>
    </form>
  </div>
  <TemplateSettings bind:config={configToEdit} />

  <SystemConfigButtonRow bind:configToEdit keys={['notifications', 'templates']} />
</div>
