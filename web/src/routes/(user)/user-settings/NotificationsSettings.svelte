<script lang="ts">
  import Combobox, { asComboboxOptions } from '#lib/components/shared-components/Combobox.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { createMutation, createQuery, readPreloadedQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { getAppriseTagsQuery } from '#lib/queries/notification.query.ts';
  import { updateMyPreferencesMutation } from '#lib/queries/user.query.ts';
  import { Button, Field, Heading, IconButton, PasswordInput, Select, Switch } from '@immich/ui';
  import { mdiPlus, mdiTrashCanOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  let emailNotificationsEnabled = $state(authManager.preferences.emailNotifications?.enabled ?? true);
  let albumInviteNotificationEnabled = $state(authManager.preferences.emailNotifications?.albumInvite ?? true);
  let albumUpdateNotificationEnabled = $state(authManager.preferences.emailNotifications?.albumUpdate ?? true);

  let appriseEnabled = $state(authManager.preferences.appriseNotifications?.enabled ?? false);
  let appriseAlbumInviteEnabled = $state(authManager.preferences.appriseNotifications?.albumInvite ?? true);
  let appriseAlbumUpdateEnabled = $state(authManager.preferences.appriseNotifications?.albumUpdate ?? true);
  let appriseUrls = $state(
    authManager.preferences.appriseNotifications?.urls.length
      ? [...authManager.preferences.appriseNotifications.urls]
      : [''],
  );
  let appriseUseServerConfig = $state(authManager.preferences.appriseNotifications?.useServerConfig ?? false);
  let appriseTag = $state(authManager.preferences.appriseNotifications?.tag ?? '');

  const config = readPreloadedQuery(getUserConfigQuery());

  const appriseTags = createQuery(() => ({ ...getAppriseTagsQuery(), enabled: config.notifications.apprise.enabled }));

  const appriseSendToOptions = $derived([
    { label: $t('apprise_urls'), value: 'urls' },
    { label: $t('tag'), value: 'tag' },
  ]);

  const updatePreferences = createMutation(() => updateMyPreferencesMutation());

  const handleSave = () =>
    updatePreferences.mutate([
      {
        userPreferencesUpdateDto: {
          emailNotifications: {
            enabled: emailNotificationsEnabled,
            albumInvite: emailNotificationsEnabled && albumInviteNotificationEnabled,
            albumUpdate: emailNotificationsEnabled && albumUpdateNotificationEnabled,
          },
          appriseNotifications: {
            enabled: appriseEnabled,
            albumInvite: appriseEnabled && appriseAlbumInviteEnabled,
            albumUpdate: appriseEnabled && appriseAlbumUpdateEnabled,
            urls: appriseUrls.map((url) => url.trim()).filter(Boolean),
            useServerConfig: appriseUseServerConfig,
            tag: appriseTag,
          },
        },
      },
    ]);

  const onsubmit = (event: Event) => {
    event.preventDefault();
  };

  const disabled = $derived(!emailNotificationsEnabled);
</script>

<section class="my-4">
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" {onsubmit}>
      <div class="flex flex-col gap-6 sm:ms-8">
        <Field label={$t('enable')} description={$t('notification_toggle_setting_description')}>
          <Switch bind:checked={emailNotificationsEnabled} />
        </Field>

        <Field label={$t('album_added')} description={$t('album_added_notification_setting_description')} {disabled}>
          <Switch bind:checked={albumInviteNotificationEnabled} />
        </Field>

        <Field label={$t('album_updated')} description={$t('album_updated_setting_description')} {disabled}>
          <Switch bind:checked={albumUpdateNotificationEnabled} />
        </Field>

        {#if config.notifications.apprise.enabled}
          <Heading size="tiny" class="mt-2">{$t('apprise_notifications')}</Heading>

          <Field label={$t('enable')} description={$t('apprise_toggle_setting_description')}>
            <Switch bind:checked={appriseEnabled} />
          </Field>

          <Field
            label={$t('album_added')}
            description={$t('apprise_album_added_description')}
            disabled={!appriseEnabled}
          >
            <Switch bind:checked={appriseAlbumInviteEnabled} />
          </Field>

          <Field
            label={$t('album_updated')}
            description={$t('apprise_album_updated_description')}
            disabled={!appriseEnabled}
          >
            <Switch bind:checked={appriseAlbumUpdateEnabled} />
          </Field>

          {#if appriseTags.data?.enabled}
            <Field
              label={$t('apprise_send_to')}
              description={$t('apprise_send_to_description')}
              disabled={!appriseEnabled}
            >
              <Select
                options={appriseSendToOptions}
                value={appriseUseServerConfig ? 'tag' : 'urls'}
                onChange={(value) => (appriseUseServerConfig = value === 'tag')}
              />
            </Field>
          {/if}

          {#if appriseUseServerConfig && appriseTags.data?.enabled}
            <Combobox
              label={$t('tag')}
              hideLabel
              disabled={!appriseEnabled}
              allowCreate
              defaultFirstOption
              options={asComboboxOptions(appriseTags.data.tags)}
              selectedOption={appriseTag ? { label: appriseTag, value: appriseTag } : undefined}
              placeholder={$t('search_tags')}
              onSelect={(option) => (appriseTag = option?.value ?? '')}
            />
          {:else}
            <div class="flex flex-col gap-2">
              {#each appriseUrls as _, i (i)}
                <div class="flex items-end gap-2">
                  <Field
                    label={i === 0 ? $t('apprise_urls') : undefined}
                    description={i === 0 ? $t('apprise_urls_description') : undefined}
                    disabled={!appriseEnabled}
                  >
                    <PasswordInput bind:value={appriseUrls[i]} autocomplete="off" />
                  </Field>
                  {#if appriseUrls.length > 1}
                    <IconButton
                      aria-label={$t('remove')}
                      onclick={() => appriseUrls.splice(i, 1)}
                      icon={mdiTrashCanOutline}
                      color="danger"
                      disabled={!appriseEnabled}
                    />
                  {/if}
                </div>
              {/each}

              <div class="flex justify-end">
                <Button
                  size="small"
                  shape="round"
                  leadingIcon={mdiPlus}
                  onclick={() => void appriseUrls.push('')}
                  disabled={!appriseEnabled || !appriseUrls.at(-1)?.trim()}
                >
                  {$t('add_url')}
                </Button>
              </div>
            </div>
          {/if}
        {/if}
      </div>

      <div class="mt-4 flex justify-end">
        <Button shape="round" type="submit" size="small" onclick={() => handleSave()}>{$t('save')}</Button>
      </div>
    </form>
  </div>
</section>
