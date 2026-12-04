import { PlacesGroupBy, placesViewSettings, type PlacesViewSettings } from '#lib/stores/preferences.store.ts';
import { type GeoSummaryCityDto } from '@immich/sdk';
import { get } from 'svelte/store';

/**
--------------
Places Grouping
--------------
*/
export interface PlacesGroup {
  id: string;
  name: string;
  places: GeoSummaryCityDto[];
}

/**
----------------------------
Places Groups Collapse/Expand
----------------------------
*/
const getCollapsedPlacesGroups = (settings: PlacesViewSettings) => {
  settings.collapsedGroups ??= {};
  const { collapsedGroups, groupBy } = settings;
  collapsedGroups[groupBy] ??= [];
  return collapsedGroups[groupBy];
};

export const isPlacesGroupCollapsed = (settings: PlacesViewSettings, groupId: string) => {
  if (settings.groupBy === PlacesGroupBy.None) {
    return false;
  }
  return getCollapsedPlacesGroups(settings).includes(groupId);
};

export const togglePlacesGroupCollapsing = (groupId: string) => {
  const settings = get(placesViewSettings);
  if (settings.groupBy === PlacesGroupBy.None) {
    return;
  }
  const collapsedGroups = getCollapsedPlacesGroups(settings);
  const groupIndex = collapsedGroups.indexOf(groupId);
  if (groupIndex === -1) {
    // Collapse
    collapsedGroups.push(groupId);
  } else {
    // Expand
    collapsedGroups.splice(groupIndex, 1);
  }
  placesViewSettings.set(settings);
};

export const collapseAllPlacesGroups = (groupIds: string[]) => {
  placesViewSettings.update((settings) => {
    const collapsedGroups = getCollapsedPlacesGroups(settings);
    collapsedGroups.length = 0;
    collapsedGroups.push(...groupIds);
    return settings;
  });
};

export const getPlaceKey = ({ country, state, city }: GeoSummaryCityDto) => JSON.stringify([country, state, city]);

export const getRepeatedCityNames = (places: GeoSummaryCityDto[]) => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { city } of places) {
    (seen.has(city) ? repeated : seen).add(city);
  }
  return repeated;
};

export const expandAllPlacesGroups = () => {
  collapseAllPlacesGroups([]);
};
