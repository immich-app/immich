<script lang="ts">
  import Combobox from '#lib/components/shared-components/Combobox.svelte';
  import { dateTimeLocalInputFormat } from '#lib/constants.ts';
  import DateInput from '#lib/elements/DateInput.svelte';
  import DurationInput from '#lib/elements/DurationInput.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import type { TimelineAsset } from '#lib/managers/timeline-manager/types.ts';
  import { getPreferredTimeZone, getTimezones, toZonedDateTime, type ZoneOption } from '#lib/modals/timezone-utils.ts';
  import { updateAssetsMutation } from '#lib/queries/asset.query.ts';
  import { executeMutation } from '#lib/queries/client.ts';
  import { getOwnedAssetsWithWarning } from '#lib/utils/asset-utils.ts';
  import { Field, FormModal, Label, Switch } from '@immich/ui';
  import { mdiCalendarEdit } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  interface Props {
    initialDate?: DateTime;
    initialTimeZone?: string;
    assets: TimelineAsset[];
    onClose: (success: boolean) => void;
  }
  let { initialDate = DateTime.now(), initialTimeZone, assets, onClose }: Props = $props();

  let showRelative = $state(false);
  let selectedDuration = $state(0);
  let selectedDate = $state(initialDate.toFormat(dateTimeLocalInputFormat));
  // the offsets (and validity) for time zones may change if the date is changed, which is why we recompute the list
  const timezones = $derived(getTimezones(selectedDate));
  let selectedOption = $state<ZoneOption | undefined>(getPreferredTimeZone(initialDate, initialTimeZone, timezones));

  const onSubmit = async () => {
    if (!showRelative && !date?.isValid) {
      onClose(false);
      return;
    }

    const ids = getOwnedAssetsWithWarning(assets, authManager.user);
    const assetBulkUpdateDto =
      !showRelative && date?.isValid
        ? { ids, dateTimeOriginal: date.toISO() }
        : { ids, dateTimeRelative: selectedDuration, timeZone: selectedOption?.value };
    await executeMutation(
      () => updateAssetsMutation({ error: { toast: 'errors.unable_to_change_date' } }),
      [{ assetBulkUpdateDto }],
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
  disabled={!showRelative && !date?.isValid}
  size="small"
>
  <Field label={$t('edit_date_and_time_by_offset')}>
    <Switch data-testid="edit-by-offset-switch" bind:checked={showRelative} class="mb-2" />
  </Field>
  {#if showRelative}
    <Label for="relativedatetime" class="mb-1 block">{$t('offset')}</Label>
    <DurationInput class="mb-2 immich-form-input w-full" id="relativedatetime" bind:value={selectedDuration} />
  {:else}
    <Label for="datetime" class="mb-1 block">{$t('date_and_time')}</Label>
    <DateInput
      class="mb-2 immich-form-input w-full"
      id="datetime"
      type="datetime-local"
      bind:value={() => selectedDate, updateSelectedDate}
    />
  {/if}
  <div class="w-full">
    <Combobox bind:selectedOption label={$t('timezone')} options={timezones} placeholder={$t('search_timezone')} />
  </div>
</FormModal>
