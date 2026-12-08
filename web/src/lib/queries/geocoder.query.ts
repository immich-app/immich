import { geocoderStatusPollInterval } from '#lib/constants.ts';
import { asMutation, queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { isGeocoderInstalling, isGeocoderUpdating } from '#lib/utils/geocoder.ts';
import {
  GeocoderUpdates,
  ManualJobName,
  cancelGeocoderDownload,
  createGeocodeRequest,
  createJob,
  getGeocoderLegacyCount,
  getGeocoderPresets,
  getGeocoderStatus,
  type GeocoderStatusResponseDto,
} from '@immich/sdk';
import { keepPreviousData, mutationOptions, queryOptions } from '@tanstack/svelte-query';

type PresetParams = Parameters<typeof getGeocoderPresets>[0];

const shouldPoll = (status?: GeocoderStatusResponseDto) =>
  !!status?.enabled &&
  (!!status.installQueued ||
    !status.desiredSelection ||
    !!status.geocodeRequest ||
    isGeocoderUpdating(status) ||
    isGeocoderInstalling(status));

export const getGeocoderStatusQuery = () =>
  queryOptions({
    queryKey: QueryKeys.geocoderStatus(),
    queryFn: ({ signal }) => getGeocoderStatus({ signal }),
    refetchInterval: ({ state }) => (shouldPoll(state.data) ? geocoderStatusPollInterval : false),
  });

export const getGeocoderLegacyCountQuery = () =>
  queryOptions({
    queryKey: QueryKeys.geocoderLegacyCount(),
    queryFn: ({ signal }) => getGeocoderLegacyCount({ signal }),
    retry: false,
  });

export const getGeocoderPresetsQuery = (params: PresetParams = {}) =>
  queryOptions({
    queryKey: QueryKeys.geocoderPresets(params),
    queryFn: ({ signal }) => getGeocoderPresets(params, { signal }),
    placeholderData: keepPreviousData,
  });

const invalidateGeocoder = () => queryClient.invalidateQueries({ queryKey: QueryKeys.geocoderStatus() });

export const createGeocodeRequestMutation = () =>
  asMutation(createGeocodeRequest, {
    onSuccess: invalidateGeocoder,
    meta: {
      success: { toast: 'admin.geocoder_regeocode_requested' },
      error: { toast: 'errors.unable_to_request_regeocode' },
    },
  });

export const cancelGeocoderDownloadMutation = () =>
  mutationOptions({
    mutationFn: (lastCheck: string) => cancelGeocoderDownload({ geocoderDownloadCancelDto: { lastCheck } }),
    onSuccess: invalidateGeocoder,
  });

export const updateGeocoderDatasetMutation = () =>
  mutationOptions({
    mutationFn: () => createJob({ jobCreateDto: { name: ManualJobName.GeocoderUpdate } }),
    onSuccess: () => {
      const params = { updates: GeocoderUpdates.Mirror };
      void queryClient
        .fetchQuery({
          ...getGeocoderPresetsQuery(params),
          staleTime: 0,
          queryFn: ({ signal }) => getGeocoderPresets({ ...params, refreshNightly: true }, { signal }),
        })
        .catch(() => {});
      // Refreshes the Custom estimates too, without restarting the catalog read that retries missing nightly sizes.
      void queryClient.invalidateQueries({ queryKey: QueryKeys.geocoderPresets() }, { cancelRefetch: false });
      return invalidateGeocoder();
    },
    meta: {
      success: { toast: 'admin.geocoder_update_started' },
      error: { toast: 'errors.unable_to_submit_job' },
    },
  });
