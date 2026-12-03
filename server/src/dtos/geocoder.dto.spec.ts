import { AdminConfigDto, defaults } from 'src/dtos/config.dto.js';
import { GeocoderStatusResponseDto, mapGeocoderStatus } from 'src/dtos/geocoder.dto.js';
import { GeocoderPhase, GeocoderPreset } from 'src/enum.js';

it.each([
  ['https://example.com/dataset', true],
  ['http://fixture:8100', true],
  ['file:///mounted/mirror', true],
  ['https://u:p@host/dataset', false],
  ['https://host/dataset?token=x', false],
  ['https://host/dataset#part', false],
  ['ftp://host', false],
  ['', false],
])('validates geocoder mirror %s', (mirrorUrl, valid) => {
  const config = structuredClone(defaults);
  config.reverseGeocoding.geocoder.mirrorUrl = mirrorUrl;
  expect(AdminConfigDto.schema.safeParse(config).success).toBe(valid);
});

it('maps the status to the public selection and excludes private metadata', () => {
  const selection = { region: 'test', mode: 'admin', poi_tier: 'major', water: 'none', quality: 'full', names: 'en' };
  const state = { private: true, phase: GeocoderPhase.Downloading };
  const result = mapGeocoderStatus(
    { enabled: true, desiredPreset: GeocoderPreset.Cities },
    selection,
    null,
    state,
    false,
  );
  expect(result.desiredSelection).toMatchObject({ poiTier: 'major' });
  expect(result.desiredSelection).not.toHaveProperty('poi_tier');
  expect(result).not.toHaveProperty('private');
  expect(GeocoderStatusResponseDto.schema.safeParse(result).success).toBe(true);
  for (const invalid of [{ phase: 'other' }, { desiredPreset: 'other' }, { lastAudit: 'yesterday' }]) {
    expect(GeocoderStatusResponseDto.schema.safeParse({ ...result, ...invalid }).success).toBe(false);
  }
});

it('reports a serving generation with a retired publisher preset', () => {
  const selection = { region: 'test', mode: 'admin', poi_tier: 'none', water: 'none', quality: 'full', names: 'en' };
  const result = mapGeocoderStatus(
    { enabled: true, desiredPreset: GeocoderPreset.Cities },
    selection,
    {
      name: 'old',
      path: '/old',
      source: 'live',
      bytes: 4,
      stamp: { preset: 'smallest', buildDate: '2026-12-02', buildVersion: 26, patchVersion: 1, selection },
    },
    null,
    false,
  );
  expect(result.serving?.preset).toBeNull();
  expect(GeocoderStatusResponseDto.schema.safeParse(result).success).toBe(true);
});
