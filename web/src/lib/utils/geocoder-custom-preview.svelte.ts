import { timeDebounceOnGeocoderPreview } from '#lib/constants.ts';
import { createQuery } from '#lib/queries/client.ts';
import { getGeocoderPresetsQuery } from '#lib/queries/geocoder.query.ts';
import type { GeocoderPreset, GeocoderPresetsResponseDto, GeocoderSelectionDto, GeocoderUpdates } from '@immich/sdk';
import type { CreateQueryResult } from '@tanstack/svelte-query';
import { isEqual } from 'lodash-es';

type Overrides = Partial<GeocoderSelectionDto>;

type CustomPreviewSource = {
  overrides: Overrides;
  base: GeocoderPreset;
  updates: GeocoderUpdates;
  catalog?: GeocoderPresetsResponseDto;
  enabled: boolean;
};

export class GeocoderCustomPreview {
  #source: () => CustomPreviewSource;
  #overrides = $derived.by(() => this.#source().overrides);
  #planned = $state<Overrides>({});
  #query: CreateQueryResult<GeocoderPresetsResponseDto>;

  hasOverrides = $derived(Object.keys(this.#overrides).length > 0);
  checking = $derived.by(
    () => this.hasOverrides && (!isEqual(this.#overrides, this.#planned) || this.#query.isLoading),
  );
  card = $derived.by(() => {
    const { base, catalog } = this.#source();
    if (!this.hasOverrides) {
      return catalog?.presets.find((card) => card.preset === base);
    }
    return this.checking ? undefined : this.#query.data?.presets.find((card) => card.preset === base);
  });
  unavailable = $derived.by(
    () =>
      !this.checking &&
      (this.#query.isError ||
        (this.hasOverrides && !this.#query.data?.catalogDate) ||
        !this.card?.available ||
        !!this.card.error),
  );
  freeBytes = $derived.by(() => (this.hasOverrides ? this.#query.data?.freeBytes : undefined));

  constructor(source: () => CustomPreviewSource) {
    this.#source = source;
    $effect(() => {
      const overrides = this.#overrides;
      const timer = setTimeout(() => (this.#planned = overrides), timeDebounceOnGeocoderPreview);
      return () => clearTimeout(timer);
    });
    this.#query = createQuery(() => ({
      ...getGeocoderPresetsQuery({ ...this.#planned, updates: this.#source().updates, includeNightly: false }),
      enabled: this.#source().enabled && Object.keys(this.#planned).length > 0,
      placeholderData: undefined,
    }));
  }

  retry() {
    void this.#query.refetch();
  }
}
