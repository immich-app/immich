import {
  GeocoderPhase,
  GeocoderPlaceSearch,
  GeocoderPreset,
  GeocoderSource,
  type GeocoderPresetDto,
  type GeocoderPresetsResponseDto,
  type GeocoderStatusResponseDto,
} from '@immich/sdk';

const citiesSelection = {
  region: 'planet',
  mode: 'admin-minimal',
  quality: 'simplified',
  poiTier: 'landmarks',
  water: 'none',
  names: 'en',
};

const mirrorCard = (preset: GeocoderPreset, figures: Partial<GeocoderPresetDto>): GeocoderPresetDto => ({
  preset,
  available: true,
  bundled: preset === GeocoderPreset.Cities,
  custom: false,
  selection: null,
  downloadBytes: null,
  diskBytes: null,
  updateBytes: null,
  updateBytesPending: false,
  updateSeconds: null,
  nightlyBytes: null,
  ...figures,
});

export const mirrorCatalog = (): GeocoderPresetsResponseDto => ({
  catalogDate: '2026-10-20',
  seedDate: '2026-10-20',
  seedDiskBytes: 180_931_781,
  freeBytes: 533_952_442_368,
  presets: [
    mirrorCard(GeocoderPreset.Cities, {
      selection: citiesSelection,
      downloadBytes: 82_173_073,
      diskBytes: 180_931_781,
      updateBytes: 396_219_112,
      nightlyBytes: 106_357,
      updateSeconds: { ssd: [15, 15], hdd: [29, 29] },
    }),
    mirrorCard(GeocoderPreset.Standard, {
      selection: { ...citiesSelection, mode: 'admin', poiTier: 'major', names: 'all' },
      downloadBytes: 307_518_143,
      diskBytes: 749_835_707,
      updateBytes: 1_123_787_809,
      nightlyBytes: 964_392,
      updateSeconds: { ssd: [47, 47], hdd: [102, 102] },
      recommendedMemoryBytes: 536_870_912,
    }),
    mirrorCard(GeocoderPreset.Streets, {
      selection: { ...citiesSelection, mode: 'no-addresses', poiTier: 'major', names: 'all' },
      downloadBytes: 2_397_661_665,
      diskBytes: 3_863_993_264,
      updateBytes: 5_461_207_117,
      nightlyBytes: 2_336_519,
      updateSeconds: { ssd: [115, 115], hdd: [235, 913] },
      recommendedMemoryBytes: 536_870_912,
    }),
    mirrorCard(GeocoderPreset.Max, {
      selection: { region: 'planet', mode: 'full', quality: 'exact', poiTier: 'all', water: 'none', names: 'all' },
      downloadBytes: 8_250_211_099,
      diskBytes: 13_134_718_943,
      updateBytes: 18_253_500_619,
      nightlyBytes: 8_101_885,
      updateSeconds: { ssd: [657, 657], hdd: [1953, 8425] },
      recommendedMemoryBytes: 2_147_483_648,
    }),
  ],
  axes: {
    region: [
      { value: 'planet', label: 'Planet (entire world)' },
      { value: 'europe', label: 'Europe' },
      { value: 'asia', label: 'Asia' },
      { value: 'north-america', label: 'North America' },
      { value: 'south-america', label: 'South America' },
      { value: 'africa', label: 'Africa' },
      { value: 'oceania', label: 'Oceania' },
      { value: 'central-america', label: 'Central America' },
      { value: 'antarctica', label: 'Antarctica' },
    ],
    mode: [
      { value: 'full', label: 'Full' },
      { value: 'no-addresses', label: 'No addresses' },
      { value: 'admin', label: 'Admin only' },
      { value: 'admin-minimal', label: 'Admin minimal' },
    ],
    quality: [
      { value: 'exact', label: 'Exact', precisionMeters: 0 },
      { value: 'simplified', label: 'Simplified', precisionMeters: 37.5 },
    ],
    poiTier: [
      { value: 'none', label: 'None', count: 0 },
      { value: 'landmarks', label: 'Landmarks', count: 185_066 },
      { value: 'major', label: 'Major', count: 719_111 },
      { value: 'notable', label: 'Notable', count: 3_559_796 },
      { value: 'all', label: 'All', count: 24_235_024 },
    ],
    water: [
      { value: 'none', label: 'None', count: 0 },
      { value: 'major', label: 'Major', count: 93_485, precisionMeters: 37.5 },
      { value: 'all', label: 'All', count: 1_245_008, precisionMeters: 37.5 },
      { value: 'all-exact', label: 'All, exact shores', count: 1_245_008, precisionMeters: 0 },
    ],
    names: [
      { value: 'en', label: 'English and subdivision codes' },
      { value: 'all', label: 'All names' },
    ],
  },
  constraints: [
    { when: { mode: 'admin-minimal' }, requires: { quality: 'simplified' } },
    { when: { mode: 'admin-minimal' }, requires: { poiTier: 'landmarks' } },
    { when: { poiTier: 'landmarks' }, requires: { mode: 'admin-minimal' } },
    { when: { water: 'all-exact' }, requires: { quality: 'exact' } },
  ],
});

export const unreachableMirrorCatalog = (): GeocoderPresetsResponseDto => {
  const catalog = mirrorCatalog();
  return {
    ...catalog,
    catalogDate: null,
    presets: catalog.presets.map((card) =>
      card.preset === GeocoderPreset.Cities
        ? { ...card, downloadBytes: null, updateBytes: null, nightlyBytes: null, updateSeconds: null }
        : mirrorCard(card.preset, { available: false }),
    ),
  };
};

export const mirrorStatus = (): GeocoderStatusResponseDto => ({
  enabled: true,
  desiredPreset: GeocoderPreset.Cities,
  desiredSelection: citiesSelection,
  installQueued: false,
  serving: {
    name: 'bundled-2026-10-20',
    source: GeocoderSource.Bundled,
    bytes: 180_931_781,
    buildDate: '2026-10-20',
    preset: GeocoderPreset.Cities,
    selection: citiesSelection,
    custom: false,
  },
  networkFilesystem: false,
  unsafeLocks: false,
  placeSearch: GeocoderPlaceSearch.Ready,
  phase: GeocoderPhase.Ready,
  lastCheck: '2026-12-10T14:58:10.237Z',
  credits: [
    {
      id: 'osm',
      text: '© OpenStreetMap contributors',
      url: 'https://www.openstreetmap.org/copyright',
      licence: 'ODbL 1.0',
      licenceUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
      notices: ['This dataset is a derivative database of OpenStreetMap, available under the ODbL 1.0.'],
    },
    {
      id: 'wikidata',
      text: 'Wikidata',
      url: 'https://www.wikidata.org/',
      licence: 'CC0 1.0',
      licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      notices: [
        "POI importance from the sitelink counts of the POIs' Wikidata items, and the landmarks tier's cut, the 250,000 landmarks with the most; Wikidata's structured data is available under CC0 1.0.",
      ],
    },
  ],
});
