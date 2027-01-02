<script lang="ts">
  import { tagChangeConfirmationThreshold } from '#lib/constants.ts';
  import { createMutation, createQuery } from '#lib/queries/client.ts';
  import {
    getAllTagsQuery,
    getTagsForAssetsQuery,
    updateAssetTagsMutation,
    upsertTagsMutation,
  } from '#lib/queries/tag.query.ts';
  import { FormModal, modalManager, toastManager } from '@immich/ui';
  import { mdiTag } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { SvelteSet } from 'svelte/reactivity';
  import Combobox, { type ComboBoxOption } from '../components/shared-components/Combobox.svelte';
  import TagPill from '../components/shared-components/TagPill.svelte';

  interface Props {
    onClose: (updated?: boolean) => void;
    assetIds: string[];
  }

  let { onClose, assetIds }: Props = $props();

  const allTagsQuery = createQuery(getAllTagsQuery);
  const assignmentsQuery = createQuery(() => getTagsForAssetsQuery(assetIds));
  const updateAssetTags = createMutation(updateAssetTagsMutation);
  const upsertTags = createMutation(upsertTagsMutation);

  const addedIds = new SvelteSet<string>();
  const removedIds = new SvelteSet<string>();

  const allTags = $derived(allTagsQuery.data ?? []);
  const tagMap = $derived(new Map(allTags.map((tag) => [tag.id, tag])));
  const assignedCounts = $derived(
    new Map((assignmentsQuery.data ?? []).map(({ tagId, assetIds }) => [tagId, assetIds?.length ?? 0])),
  );
  const selectedTags = $derived([
    ...[...assignedCounts]
      .filter(([id]) => !addedIds.has(id) && !removedIds.has(id))
      .map(([id, count]) => ({ id, count })),
    ...[...addedIds].map((id) => ({ id, count: assetIds.length })),
  ]);
  const fullTagIds = $derived(
    new Set(selectedTags.filter(({ count }) => count === assetIds.length).map(({ id }) => id)),
  );
  const isReady = $derived(allTagsQuery.isSuccess && assignmentsQuery.isSuccess);
  const isBusy = $derived(updateAssetTags.isPending || upsertTags.isPending);

  const onSubmit = async () => {
    if (!isReady || isBusy) {
      return;
    }

    const tagIds = [...addedIds];
    const untagIds = [...removedIds];
    if (tagIds.length === 0 && untagIds.length === 0) {
      onClose(false);
      return;
    }

    if (
      assetIds.length > tagChangeConfirmationThreshold &&
      !(await modalManager.showDialog({
        prompt: $t('modify_tags_confirmation', { values: { count: assetIds.length } }),
      }))
    ) {
      return;
    }

    updateAssetTags.mutate([{ assetIds, tagIds, untagIds }], {
      onSuccess: ({ taggedCount, untaggedCount }) => {
        if (taggedCount) {
          toastManager.primary($t('tagged_assets', { values: { count: taggedCount } }));
        }
        if (untaggedCount) {
          toastManager.primary($t('removed_tagged_assets', { values: { count: untaggedCount } }));
        }
        onClose(true);
      },
    });
  };

  const handleSelect = (option?: ComboBoxOption) => {
    if (!option || isBusy) {
      return;
    }

    if (option.id) {
      selectTag(option.value);
      return;
    }

    upsertTags.mutate([{ tagUpsertDto: { tags: [option.label] } }], { onSuccess: ([newTag]) => selectTag(newTag.id) });
  };

  const selectTag = (id: string) => {
    removedIds.delete(id);
    if (assignedCounts.get(id) !== assetIds.length) {
      addedIds.add(id);
    }
  };

  const handleRemove = (id: string) => {
    if (isBusy) {
      return;
    }

    addedIds.delete(id);
    if (assignedCounts.has(id)) {
      removedIds.add(id);
    }
  };

  const getTooltipText = (count: number) => {
    if (count < assetIds.length) {
      return $t('tag_on_some_selected_assets', { values: { count, total: assetIds.length } });
    }

    return assetIds.length > 1 ? $t('tag_on_all_selected_assets', { values: { total: assetIds.length } }) : undefined;
  };
</script>

<FormModal
  size="small"
  title={$t('tag_add_edit')}
  icon={mdiTag}
  {onClose}
  {onSubmit}
  submitText={$t('save_tags')}
  onOpenAutoFocus={(event) => event.preventDefault()}
  disabled={!isReady || isBusy || (selectedTags.length === 0 && assignedCounts.size === 0)}
>
  {#if allTagsQuery.isError || assignmentsQuery.isError}
    <p role="alert">{$t('errors.failed_to_tag_assets')}</p>
  {/if}
  <div class="my-4 flex flex-col gap-2">
    <Combobox
      onSelect={handleSelect}
      label={$t('tag')}
      allowCreate
      disabled={isBusy}
      defaultFirstOption
      clearOnSelect
      onEnterEmpty={onSubmit}
      options={allTags
        .filter((tag) => !fullTagIds.has(tag.id))
        .map((tag) => ({ id: tag.id, label: tag.value, value: tag.id }))}
      placeholder={$t('search_tags')}
      forceFocus={isReady && !isBusy}
    />
  </div>
  <section class="flex flex-wrap gap-1 pt-2">
    {#each selectedTags as { id, count } (id)}
      {const tag = $derived(tagMap.get(id))}
      {#if tag}
        <TagPill
          label={tag.value}
          partial={count < assetIds.length}
          tooltipText={getTooltipText(count)}
          onRemove={() => handleRemove(id)}
        />
      {/if}
    {/each}
  </section>
</FormModal>
