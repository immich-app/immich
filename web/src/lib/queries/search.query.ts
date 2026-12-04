import { exploreGeoSummaryLimit, landmarkPageSize } from '#lib/constants.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import {
  GeoSummaryGroup,
  getExploreData,
  getGeoSummary,
  getLandmarks,
  getSearchSuggestions,
  searchAssets,
  searchLargeAssets,
  searchPerson,
  searchPlaces,
  searchSmart,
  type AssetResponseDto,
  type MetadataSearchDto,
  type PlacesResponseDto,
  type SearchResponseDto,
  type SmartSearchDto,
} from '@immich/sdk';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryKey } from '@tanstack/svelte-query';

type SearchSuggestionsParams = Parameters<typeof getSearchSuggestions>[0];
type SearchPersonParams = Parameters<typeof searchPerson>[0];
type SearchPlacesParams = Parameters<typeof searchPlaces>[0];
type GeoSummaryParams = Parameters<typeof getGeoSummary>[0];

export const getSearchSuggestionsQuery = (params: SearchSuggestionsParams) =>
  queryOptions({
    queryKey: QueryKeys.searchSuggestions(params),
    queryFn: ({ signal }) => getSearchSuggestions(params, { signal }),
    staleTime: 0,
  });

export const searchPersonQuery = (params: SearchPersonParams) =>
  queryOptions({
    queryKey: QueryKeys.searchPerson(params),
    queryFn: ({ signal }) => searchPerson(params, { signal }),
    staleTime: 0,
  });

export const searchPlacesQuery = (params: SearchPlacesParams) =>
  queryOptions({
    queryKey: QueryKeys.searchPlaces(params),
    queryFn: ({ signal }) => searchPlaces(params, { signal }),
    staleTime: 0,
  });

export const isGeocoderPlace = ({ country, countryCode, type }: PlacesResponseDto) =>
  country !== undefined || countryCode !== undefined || type !== undefined;

export const formatPlaceLabel = (place: PlacesResponseDto) => {
  const { name, admin1name, admin2name, country } = place;
  return isGeocoderPlace(place)
    ? [...new Set([name, admin2name, admin1name, country].filter(Boolean))].join(', ')
    : [name, admin1name, admin2name].filter(Boolean).join(', ');
};

export const getExploreDataQuery = () =>
  queryOptions({
    queryKey: QueryKeys.searchExplore(),
    queryFn: ({ signal }) => getExploreData({ signal }),
  });

export const getGeoSummaryQuery = (params: GeoSummaryParams) =>
  queryOptions({
    queryKey: QueryKeys.searchGeoSummary(params),
    queryFn: ({ signal }) => getGeoSummary(params, { signal }),
  });

export const getCitySummaryQuery = () => getGeoSummaryQuery({ groups: [GeoSummaryGroup.Cities] });

export const getLandmarksQuery = (query: string) =>
  infiniteQueryOptions({
    queryKey: QueryKeys.searchLandmarks({ query }),
    queryFn: ({ pageParam, signal }) =>
      getLandmarks({ query: query || undefined, size: landmarkPageSize, cursor: pageParam }, { signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    // Only the full list is reloaded when the page opens, so a search drops its pages once nothing shows them.
    ...(query && { gcTime: 0 }),
  });

export const getExploreGeoSummaryQuery = () =>
  getGeoSummaryQuery({
    groups: [GeoSummaryGroup.Countries, GeoSummaryGroup.Landmarks],
    limit: exploreGeoSummaryLimit,
  });

const searchResultsOptions = {
  initialPageParam: 1,
  getNextPageParam: ({ assets }: SearchResponseDto) => (assets.nextPage ? Number(assets.nextPage) : undefined),
  staleTime: 0,
  gcTime: 0,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  meta: { error: { toast: 'loading_search_results_failed' } },
} as const;

export const searchAssetsQuery = (dto: MetadataSearchDto) =>
  infiniteQueryOptions({
    ...searchResultsOptions,
    queryKey: QueryKeys.searchMetadata(dto),
    queryFn: ({ pageParam, signal }) => searchAssets({ metadataSearchDto: { ...dto, page: pageParam } }, { signal }),
  });

export const searchSmartQuery = (dto: SmartSearchDto) =>
  infiniteQueryOptions({
    ...searchResultsOptions,
    queryKey: QueryKeys.searchSmart(dto),
    queryFn: ({ pageParam, signal }) => searchSmart({ smartSearchDto: { ...dto, page: pageParam } }, { signal }),
  });

export const updateSearchResults = (queryKey: QueryKey, update: (assets: AssetResponseDto[]) => AssetResponseDto[]) =>
  queryClient.setQueryData<InfiniteData<SearchResponseDto, number>>(
    queryKey,
    (results) =>
      results && {
        ...results,
        pages: results.pages.map((page) => ({ ...page, assets: { ...page.assets, items: update(page.assets.items) } })),
      },
  );

export const searchLargeAssetsQuery = () =>
  queryOptions({
    queryKey: QueryKeys.searchLargeAssets(),
    queryFn: ({ signal }) => searchLargeAssets({ minFileSize: 0 }, { signal }),
  });
