import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { searchManager } from '#lib/managers/search-manager.svelte.ts';
import type { MetadataSearchDto } from '@immich/sdk';

describe('SearchManager', () => {
  beforeEach(() => {
    localStorage.clear();
    searchManager.reset();
  });

  it('defaults to smart search', () => {
    expect(searchManager.filter.queryType).toBe('smart');
  });

  it('remembers the selected query type', () => {
    searchManager.setQueryType('metadata');
    expect(searchManager.filter.queryType).toBe('metadata');

    searchManager.reset();
    expect(searchManager.filter.queryType).toBe('metadata');
  });

  it('overrides a previously stored query type', () => {
    localStorage.setItem('searchQueryType', 'metadata');
    searchManager.reset();

    searchManager.setQueryType('smart');
    searchManager.reset();
    expect(searchManager.filter.queryType).toBe('smart');
  });

  it('ignores an invalid stored query type', () => {
    localStorage.setItem('searchQueryType', 'invalid');
    searchManager.reset();
    expect(searchManager.filter.queryType).toBe('smart');
  });

  it('clears the filters when the user logs out', () => {
    searchManager.setQuery({ query: 'beach', personIds: ['person-1'] } as MetadataSearchDto);

    expect(searchManager.filter.query).toBe('beach');
    expect(searchManager.filter.personIds.size).toBe(1);

    eventManager.emit('AuthLogout');

    expect(searchManager.filter.query).toBe('');
    expect(searchManager.filter.personIds.size).toBe(0);
  });
});
