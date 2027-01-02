<script lang="ts">
  import { createQuery } from '#lib/queries/client.ts';
  import { getDuplicateQuery } from '#lib/queries/duplicate.query.ts';
  import { Route } from '#lib/route.ts';
  import type { AssetResponseDto } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiContentDuplicate } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    asset: AssetResponseDto;
    isOwner: boolean;
  };

  const { asset, isOwner }: Props = $props();

  const duplicateQuery = createQuery(() => ({
    ...getDuplicateQuery(asset.duplicateId),
    enabled: isOwner && !!asset.duplicateId,
  }));
  const group = $derived(duplicateQuery.data);
</script>

{#if group}
  {const count = $derived(group.assets.length - 1)}
  {const isSuggestedKeep = $derived(group.suggestedKeepAssetIds.includes(asset.id))}
  <div class="flex gap-4 py-4">
    <div><Icon icon={mdiContentDuplicate} size="24" /></div>

    <div>
      <p>
        <a
          href={Route.duplicatesUtility({ duplicateId: group.duplicateId })}
          title={$t('review_duplicates')}
          class="hover:text-primary"
        >
          {isSuggestedKeep
            ? $t('asset_has_duplicates', { values: { count } })
            : $t('asset_duplicate_of', { values: { count } })}
        </a>
      </p>
      <p class="text-sm">{isSuggestedKeep ? $t('asset_has_duplicates_hint') : $t('asset_duplicate_of_hint')}</p>
    </div>
  </div>
{/if}
