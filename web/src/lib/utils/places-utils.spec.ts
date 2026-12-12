import { getRepeatedCityNames } from '#lib/utils/places-utils.ts';

const place = (city: string, state: string | null, country: string | null) => ({
  city,
  state,
  country,
  assetCount: 1,
  coverAssetId: 'asset-id',
});

describe('getRepeatedCityNames', () => {
  it('names the cities that appear more than once', () => {
    const places = [
      place('Springfield', 'Illinois', 'United States'),
      place('Paris', 'Île-de-France', 'France'),
      place('Springfield', 'Missouri', 'United States'),
    ];

    expect(getRepeatedCityNames(places)).toEqual(new Set(['Springfield']));
  });

  it('names no city when every name is different', () => {
    const places = [place('Paris', null, 'France'), place('Tokyo', null, 'Japan')];

    expect(getRepeatedCityNames(places)).toEqual(new Set());
  });
});
