<script lang="ts">
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { castManager } from '#lib/managers/cast-manager.svelte.ts';
  import { userPreferencesManager } from '#lib/managers/user-preferences-manager.svelte.ts';
  import { createMutation, createPreloadedQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { updateMyPreferencesMutation } from '#lib/queries/user.query.ts';
  import { AssetOrder, PersonUpdateStrategy } from '@immich/sdk';
  import { Button, Field, Input, NumberInput, Select, Switch } from '@immich/ui';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  const query = createPreloadedQuery(getUserConfigQuery);
  const config = $derived(query.data);
  const updatePreferences = createMutation(() => updateMyPreferencesMutation());

  // Albums
  let defaultAssetOrder = $state(authManager.preferences.albums?.defaultAssetOrder ?? AssetOrder.Desc);

  // Folders
  let foldersEnabled = $state(authManager.preferences.folders?.enabled ?? false);
  let foldersSidebar = $state(authManager.preferences.folders?.sidebarWeb ?? false);

  // Memories
  let memoriesEnabled = $state(authManager.preferences.memories?.enabled ?? true);
  let memoriesDuration = $state(authManager.preferences.memories?.duration ?? 5);
  let memoriesSidebar = $state(authManager.preferences.memories?.sidebarWeb ?? false);

  // People
  let peopleEnabled = $state(authManager.preferences.people?.enabled ?? false);
  let peopleSidebar = $state(authManager.preferences.people?.sidebarWeb ?? false);
  let peopleMinFaces = $state(
    authManager.preferences.people?.minimumFaces ?? config.machineLearning.facialRecognition.minFaces,
  );
  let peopleUpdateStrategy = $state(authManager.preferences.people?.updateStrategy ?? PersonUpdateStrategy.Everyone);

  // Ratings
  let ratingsEnabled = $state(authManager.preferences.ratings?.enabled ?? false);

  // Shared links
  let sharedLinksEnabled = $state(authManager.preferences.sharedLinks?.enabled ?? true);
  let sharedLinkSidebar = $state(authManager.preferences.sharedLinks?.sidebarWeb ?? false);

  // Tags
  let tagsEnabled = $state(authManager.preferences.tags?.enabled ?? false);
  let tagsSidebar = $state(authManager.preferences.tags?.sidebarWeb ?? false);

  // Cast
  let gCastEnabled = $state(authManager.preferences.cast?.gCastEnabled ?? false);
  let castReceiverAppId = $state(userPreferencesManager.castReceiverAppId);

  // Recently added
  let recentlyAddedSidebar = $state(authManager.preferences.recentlyAdded?.sidebarWeb ?? false);

  const handleSave = () => {
    const castChanged =
      gCastEnabled !== authManager.preferences.cast.gCastEnabled ||
      castReceiverAppId.trim() !== userPreferencesManager.castReceiverAppId;

    updatePreferences.mutate(
      [
        {
          userPreferencesUpdateDto: {
            albums: { defaultAssetOrder },
            folders: { enabled: foldersEnabled, sidebarWeb: foldersSidebar },
            memories: { enabled: memoriesEnabled, duration: memoriesDuration, sidebarWeb: memoriesSidebar },
            people: {
              enabled: peopleEnabled,
              sidebarWeb: peopleSidebar,
              minimumFaces: peopleMinFaces,
              updateStrategy: peopleUpdateStrategy,
            },
            ratings: { enabled: ratingsEnabled },
            sharedLinks: { enabled: sharedLinksEnabled, sidebarWeb: sharedLinkSidebar },
            tags: { enabled: tagsEnabled, sidebarWeb: tagsSidebar },
            cast: { gCastEnabled },
            recentlyAdded: { sidebarWeb: recentlyAddedSidebar },
          },
        },
      ],
      {
        onSuccess: () => {
          userPreferencesManager.castReceiverAppId = castReceiverAppId;
          if (castChanged) {
            castManager.disconnect();
            location.reload();
          }
        },
      },
    );
  };

  const onsubmit = (event: Event) => {
    event.preventDefault();
  };
</script>

<section class="my-4">
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" {onsubmit}>
      <div class="flex flex-col sm:ms-4 md:ms-8">
        <SettingAccordion key="albums" title={$t('albums')} subtitle={$t('albums_feature_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('albums_default_sort_order')} description={$t('albums_default_sort_order_description')}>
              <Select
                options={[
                  { label: $t('oldest_first'), value: AssetOrder.Asc },
                  { label: $t('newest_first'), value: AssetOrder.Desc },
                ]}
                bind:value={defaultAssetOrder}
              />
            </Field>
          </div>
        </SettingAccordion>

        <SettingAccordion key="folders" title={$t('folders')} subtitle={$t('folders_feature_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('enable')}>
              <Switch bind:checked={foldersEnabled} />
            </Field>

            {#if foldersEnabled}
              <Field label={$t('sidebar')} description={$t('sidebar_display_description')}>
                <Switch bind:checked={foldersSidebar} />
              </Field>
            {/if}
          </div>
        </SettingAccordion>

        <SettingAccordion key="memories" title={$t('time_based_memories')} subtitle={$t('photos_from_previous_years')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('enable')}>
              <Switch bind:checked={memoriesEnabled} />
            </Field>

            {#if memoriesEnabled}
              <Field label={$t('sidebar')} description={$t('sidebar_display_description')}>
                <Switch bind:checked={memoriesSidebar} />
              </Field>
            {/if}

            <Field label={$t('duration')} description={$t('time_based_memories_duration')}>
              <NumberInput bind:value={memoriesDuration} />
            </Field>
          </div>
        </SettingAccordion>

        <SettingAccordion key="people" title={$t('people')} subtitle={$t('people_feature_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('enable')}>
              <Switch bind:checked={peopleEnabled} />
            </Field>

            {#if peopleEnabled}
              <Field label={$t('sidebar')} description={$t('sidebar_display_description')}>
                <Switch bind:checked={peopleSidebar} />
              </Field>
              <Field label={$t('minFaces')} description={$t('minFaces_description')}>
                <NumberInput bind:value={peopleMinFaces} />
              </Field>
              <Field label={$t('person_update_strategy')} description={$t('person_update_strategy_description')}>
                <Select
                  options={[
                    { label: $t('person_update_strategy_everyone'), value: PersonUpdateStrategy.Everyone },
                    { label: $t('person_update_strategy_self'), value: PersonUpdateStrategy.Self },
                  ]}
                  bind:value={peopleUpdateStrategy}
                />
              </Field>
            {/if}
          </div>
        </SettingAccordion>

        <SettingAccordion key="rating" title={$t('rating')} subtitle={$t('rating_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('enable')}>
              <Switch bind:checked={ratingsEnabled} />
            </Field>
          </div>
        </SettingAccordion>

        <SettingAccordion key="shared-links" title={$t('shared_links')} subtitle={$t('shared_links_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('enable')}>
              <Switch bind:checked={sharedLinksEnabled} />
            </Field>

            {#if sharedLinksEnabled}
              <Field label={$t('sidebar')} description={$t('sidebar_display_description')}>
                <Switch bind:checked={sharedLinkSidebar} />
              </Field>
            {/if}
          </div>
        </SettingAccordion>

        <SettingAccordion key="tags" title={$t('tags')} subtitle={$t('tag_feature_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('enable')}>
              <Switch bind:checked={tagsEnabled} />
            </Field>

            {#if tagsEnabled}
              <Field label={$t('sidebar')} description={$t('sidebar_display_description')}>
                <Switch bind:checked={tagsSidebar} />
              </Field>
            {/if}
          </div>
        </SettingAccordion>

        <SettingAccordion key="cast" title={$t('cast')} subtitle={$t('cast_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('gcast_enabled')} description={$t('gcast_enabled_description')}>
              <Switch bind:checked={gCastEnabled} />
            </Field>
            <Field
              label={$t('cast_receiver_app_id_override')}
              description={$t('cast_receiver_app_id_override_description')}
            >
              <Input bind:value={castReceiverAppId} placeholder={config.server.castReceiverAppId} />
            </Field>
          </div>
        </SettingAccordion>

        <SettingAccordion key="recentlyAdded" title={$t('recently_added')} subtitle={$t('recently_added_description')}>
          <div class="mt-4 flex flex-col gap-4 sm:ms-4">
            <Field label={$t('sidebar')} description={$t('sidebar_display_description')}>
              <Switch bind:checked={recentlyAddedSidebar} />
            </Field>
          </div>
        </SettingAccordion>

        <div class="mt-4 flex justify-end">
          <Button shape="round" type="submit" size="small" onclick={() => handleSave()}>{$t('save')}</Button>
        </div>
      </div>
    </form>
  </div>
</section>
