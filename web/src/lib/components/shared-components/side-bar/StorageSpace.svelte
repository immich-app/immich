<script lang="ts">
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { Meter } from '@immich/ui';
  import { t } from 'svelte-i18n';

  const quotaBytes = $derived(authManager.user.quotaSizeInBytes);
  const usedBytes = $derived(authManager.user.quotaUsageInBytes ?? 0);

  const thresholds = [
    { from: 0.8, className: 'bg-warning' },
    { from: 0.95, className: 'bg-danger' },
  ];

  const getUsageLabel = (maxPrecision?: number) => {
    const used = getByteUnitString(usedBytes, $locale, maxPrecision);
    if (quotaBytes === null) {
      return $t('storage_usage_unlimited', { values: { used } });
    }

    return $t('storage_usage', { values: { used, available: getByteUnitString(quotaBytes, $locale, maxPrecision) } });
  };
</script>

<div class="min-w-52 bg-light-100 p-4 text-sm" title={getUsageLabel(3)}>
  {#if quotaBytes === null}
    <div class="flex flex-col gap-2 leading-6">
      <span class="font-medium text-immich-dark-gray dark:text-white">{$t('storage')}</span>
      <div class="flex items-center justify-between">
        <span class="text-gray-500 dark:text-gray-300">{getUsageLabel()}</span>
        <span class="text-xl leading-none" aria-label={$t('unlimited')}>∞</span>
      </div>
    </div>
  {:else}
    <Meter
      size="tiny"
      class="bg-light-200"
      containerClass="gap-2 leading-6"
      label={$t('storage')}
      valueLabel={getUsageLabel()}
      value={usedBytes / quotaBytes}
      {thresholds}
    />
  {/if}
</div>
