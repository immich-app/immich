<script lang="ts">
  import Combobox from '#lib/components/shared-components/Combobox.svelte';
  import { dateTimeLocalInputFormat } from '#lib/constants.ts';
  import DateInput from '#lib/elements/DateInput.svelte';
  import type { TimelineAsset } from '#lib/managers/timeline-manager/types.ts';
  import { getPreferredTimeZone, getTimezones, toZonedDateTime, type ZoneOption } from '#lib/modals/timezone-utils.ts';
  import { updateAssetMutation } from '#lib/queries/asset.query.ts';
  import { executeMutation } from '#lib/queries/client.ts';
  import { FormModal, Label } from '@immich/ui';
  import { mdiCalendarEdit } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  interface Props {
    initialDate?: DateTime;
    initialTimeZone?: string;
    asset: TimelineAsset;
    onClose: (success: boolean) => void;
  }

  let { initialDate = DateTime.now(), initialTimeZone, asset, onClose }: Props = $props();

  let selectedDate = $state(initialDate.toFormat(dateTimeLocalInputFormat));
  const timezones = $derived(getTimezones(selectedDate));
  let selectedOption = $state<ZoneOption | undefined>(getPreferredTimeZone(initialDate, initialTimeZone, timezones));

  const onSubmit = async () => {
    if (!date?.isValid) {
      onClose(false);
      return;
    }

    await executeMutation(
      () => updateAssetMutation({ error: { toast: 'errors.unable_to_change_date' } }),
      [{ id: asset.id, updateAssetDto: { dateTimeOriginal: date.toISO() } }],
      { onSuccess: () => onClose(true), onError: () => onClose(false) },
    );
  };

  const updateSelectedDate = (value: string) => {
    selectedDate = value;
    selectedOption = getPreferredTimeZone(initialDate, initialTimeZone, timezones, selectedOption);
  };

  // when changing the time zone, assume the configured date/time is meant for that time zone (instead of updating it)
  const date = $derived(selectedOption ? toZonedDateTime(selectedDate, selectedOption.value) : undefined);
</script>

<FormModal
  title={$t('edit_date_and_time')}
  icon={mdiCalendarEdit}
  onClose={() => onClose(false)}
  {onSubmit}
  submitText={$t('confirm')}
  disabled={!date?.isValid}
  size="small"
>
  <Label for="datetime" class="mb-1 block">{$t('date_and_time')}</Label>
  <DateInput
    class="mb-2 immich-form-input w-full"
    id="datetime"
    type="datetime-local"
    bind:value={() => selectedDate, updateSelectedDate}
  />
  <div class="w-full">
    <Combobox bind:selectedOption label={$t('timezone')} options={timezones} placeholder={$t('search_timezone')} />
  </div>
</FormModal>
