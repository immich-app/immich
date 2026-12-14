import { AdminConfigDto, defaults } from 'src/dtos/config.dto.js';
import {
  GeocodeRequestCreateDto,
  GeocoderStatusResponseDto,
  mapGeocoderCredit,
  mapGeocoderStatus,
} from 'src/dtos/geocoder.dto.js';
import { GeocoderPhase, GeocoderPlaceSearch, GeocoderPreset } from 'src/enum.js';

describe('AdminConfigDto', () => {
  it.each([
    ['https://example.com/dataset', true],
    ['http://fixture:8100', true],
    ['file:///mounted/mirror', true],
    ['https://u:p@host/dataset', false],
    ['https://host/dataset?token=x', false],
    ['https://host/dataset#part', false],
    ['ftp://host', false],
    ['', false],
  ])('should validate geocoder mirror %s', (mirrorUrl, valid) => {
    const config = structuredClone(defaults);
    config.reverseGeocoding.geocoder.mirrorUrl = mirrorUrl;
    expect(AdminConfigDto.schema.safeParse(config).success).toBe(valid);
  });

  it.each([
    [null, true],
    ['major', true],
    ['everything', false],
  ])('should validate the customised POI tier %s', (poiTier, valid) => {
    const config = structuredClone(defaults);
    config.reverseGeocoding.geocoder.customize.poiTier = poiTier;
    expect(AdminConfigDto.schema.safeParse(config).success).toBe(valid);
    const request = { requestId: '5f6c1b7e-3b0a-4c39-9a3e-0f7d6b8a1c2d', preset: GeocoderPreset.Cities };
    const customize = config.reverseGeocoding.geocoder.customize;
    expect(GeocodeRequestCreateDto.schema.safeParse({ ...request, customize }).success).toBe(valid);
  });
});

describe(mapGeocoderStatus.name, () => {
  it('should map the status to the public selection and exclude private metadata', () => {
    const selection = { region: 'test', mode: 'admin', poi_tier: 'major', water: 'none', quality: 'full', names: 'en' };
    const seedSearch = { name: 'bundled-2026-12-02', state: GeocoderPlaceSearch.Building };
    const state = { private: true, phase: GeocoderPhase.Downloading, seedSearch };
    const result = mapGeocoderStatus(
      {
        enabled: true,
        desiredPreset: GeocoderPreset.Cities,
        credits: [],
        networkFilesystem: false,
        unsafeLocks: false,
        placeSearch: GeocoderPlaceSearch.Building,
      },
      selection,
      null,
      state,
    );
    expect(result.desiredSelection).toMatchObject({ poiTier: 'major' });
    expect(result.desiredSelection).not.toHaveProperty('poi_tier');
    expect(result).not.toHaveProperty('private');
    expect(result).not.toHaveProperty('seedSearch');
    expect(result.placeSearch).toBe(GeocoderPlaceSearch.Building);
    expect(GeocoderStatusResponseDto.schema.safeParse(result).success).toBe(true);
    for (const invalid of [
      { phase: 'other' },
      { desiredPreset: 'other' },
      { lastAudit: 'yesterday' },
      { placeSearch: 'other' },
    ]) {
      expect(GeocoderStatusResponseDto.schema.safeParse({ ...result, ...invalid }).success).toBe(false);
    }
  });

  it('should report a serving generation with a retired publisher preset', () => {
    const selection = { region: 'test', mode: 'admin', poi_tier: 'none', water: 'none', quality: 'full', names: 'en' };
    const result = mapGeocoderStatus(
      {
        enabled: true,
        desiredPreset: GeocoderPreset.Cities,
        credits: [],
        networkFilesystem: false,
        unsafeLocks: false,
        placeSearch: GeocoderPlaceSearch.Ready,
      },
      selection,
      {
        name: 'old',
        path: '/old',
        source: 'live',
        dataBytes: 4,
        bytes: 4,
        custom: false,
        stamp: { preset: 'smallest', buildDate: '2026-12-02', buildVersion: 26, patchVersion: 1, selection },
      },
      null,
    );
    expect(result.serving?.preset).toBeNull();
    expect(GeocoderStatusResponseDto.schema.safeParse(result).success).toBe(true);
  });
});

describe(mapGeocoderCredit.name, () => {
  it('should map dataset credits to camel case with their notices', () => {
    const credit = {
      id: 'osm',
      text: '© OpenStreetMap contributors',
      url: 'https://osm.org/copyright',
      licence: 'ODbL',
    };
    expect(mapGeocoderCredit({ ...credit, licence_url: 'https://odbl', notices: ['Derivative database'] })).toEqual({
      ...credit,
      licenceUrl: 'https://odbl',
      notices: ['Derivative database'],
    });
    expect(mapGeocoderCredit(credit)).toEqual({ ...credit, licenceUrl: undefined, notices: [] });
  });
});
