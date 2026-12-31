<script lang="ts">
  import { dateTimeLocalInputFormat } from '#lib/constants.ts';
  import DateInput from '#lib/elements/DateInput.svelte';
  import { TimelineManager } from '#lib/managers/timeline-manager/timeline-manager.svelte.ts';
  import type { TimelineAsset } from '#lib/managers/timeline-manager/types.ts';
  import { FormModal, HStack, VStack } from '@immich/ui';
  import { mdiNavigationVariantOutline } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  interface Props {
    timelineManager: TimelineManager;
    onClose: (asset?: TimelineAsset) => void;
  }

  let { timelineManager, onClose }: Props = $props();

  let selectedDate = $state(DateTime.now().toFormat(dateTimeLocalInputFormat));
  const date = $derived(DateTime.fromISO(selectedDate, { zone: 'utc' }));

  const onSubmit = async () => {
    if (!date.isValid) {
      onClose();
      return;
    }

    const asset = await timelineManager.getClosestAssetToDate(date.toObject());
    onClose(asset);
  };
</script>

<FormModal
  title={$t('navigate_to_time')}
  icon={mdiNavigationVariantOutline}
  onClose={() => onClose()}
  {onSubmit}
  submitText={$t('confirm')}
  disabled={!date.isValid}
  size="medium"
>
  <VStack fullWidth>
    <HStack fullWidth>
      <label class="immich-form-label" for="datetime">{$t('date_and_time')}</label>
    </HStack>
    <HStack fullWidth>
      <DateInput
        class="immich-form-input w-full text-gray-700"
        id="datetime"
        type="datetime-local"
        bind:value={selectedDate}
      />
    </HStack>
  </VStack>
</FormModal>
