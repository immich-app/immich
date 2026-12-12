<script lang="ts">
  import { geocoderStatusPollInterval } from '#lib/constants.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { getGeocoderStatusQuery } from '#lib/queries/geocoder.query.ts';
  import { datasetNames } from '#lib/utils/geocoder-display.ts';
  import { Icon } from '@immich/ui';
  import { mdiTrayArrowDown } from '@mdi/js';
  import { t } from 'svelte-i18n';

  const status = createQuery(() => ({ ...getGeocoderStatusQuery(), refetchInterval: geocoderStatusPollInterval }));
  const download = $derived(status.data?.enabled && status.data.download);
</script>

{#if download}
  <div class="mt-3 flex justify-end">
    <div
      role="status"
      class="flex items-center gap-2.5 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-sm"
    >
      <Icon icon={mdiTrayArrowDown} size="18" class="text-primary" />
      {$t('admin.geocoder_downloading_dataset', {
        values: { dataset: $t(datasetNames[download.custom ? 'custom' : download.preset]) },
      })}
      <span aria-hidden="true" class="h-1.5 w-[72px] overflow-hidden rounded-sm bg-primary/15">
        <span class="block h-full rounded-sm bg-primary" style:width={download.percent + '%'}></span>
      </span>
      <span>{download.percent}%</span>
    </div>
  </div>
{/if}
