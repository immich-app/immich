import { geocoderSizesPollInterval, geocoderStatusPollInterval } from '#lib/constants.ts';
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
import { isEqual } from 'lodash-es';

type PresetParams = Parameters<typeof getGeocoderPresets>[0];

const shouldPoll = (status?: GeocoderStatusResponseDto) =>
  !!status?.enabled &&
  (!!status.installQueued ||
    !status.desiredSelection ||
    !!status.geocodeRequest ||
    isGeocoderUpdating(status) ||
    isGeocoderInstalling(status));

const isChangingDataset = (status?: GeocoderStatusResponseDto) =>
  !!status && (!!status.installQueued || isGeocoderUpdating(status) || isGeocoderInstalling(status));

const hasFinishedChangingDataset = (previous?: GeocoderStatusResponseDto, current?: GeocoderStatusResponseDto) =>
  isChangingDataset(previous) && !isChangingDataset(current);

export const getGeocoderStatusQuery = () =>
  queryOptions({
    queryKey: QueryKeys.geocoderStatus(),
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<GeocoderStatusResponseDto>(QueryKeys.geocoderStatus());
      const status = await getGeocoderStatus({ signal });
      if (hasFinishedChangingDataset(previous, status)) {
        void queryClient.invalidateQueries({ queryKey: QueryKeys.geocoderPresets() });
      }
      return status;
    },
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
    refetchInterval: ({ state }) =>
      state.data?.presets.some((card) => card.updateBytesPending) ? geocoderSizesPollInterval : false,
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

const refreshNightlySizes = async (params: PresetParams) => {
  const { queryKey } = getGeocoderPresetsQuery(params);
  if (queryClient.getQueryData(queryKey) === undefined) {
    // cancelling a first load leaves no data and nothing loading, which reads as an unreachable mirror
    await queryClient.refetchQueries({ queryKey, exact: true }, { cancelRefetch: false });
  }
  await queryClient.cancelQueries({ queryKey, exact: true });
  try {
    queryClient.setQueryData(queryKey, await getGeocoderPresets({ ...params, refreshNightly: true }));
  } catch {
    await queryClient.invalidateQueries({ queryKey, exact: true });
  }
};

export const updateGeocoderDatasetMutation = () =>
  mutationOptions({
    mutationFn: () => createJob({ jobCreateDto: { name: ManualJobName.GeocoderUpdate } }),
    onSuccess: () => {
      const params = { updates: GeocoderUpdates.Mirror };
      const { queryKey } = getGeocoderPresetsQuery(params);
      void refreshNightlySizes(params);
      void queryClient.invalidateQueries({
        queryKey: QueryKeys.geocoderPresets(),
        predicate: ({ queryKey: key }) => !isEqual(key, queryKey),
      });
      return invalidateGeocoder();
    },
    meta: {
      success: { toast: 'admin.geocoder_update_started' },
      error: { toast: 'errors.unable_to_submit_job' },
    },
  });
