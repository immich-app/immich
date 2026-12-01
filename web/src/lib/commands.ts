import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { readPreloadedQuery } from '#lib/queries/client.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { Route } from '#lib/route.ts';
import { copyToClipboard } from '#lib/utils.ts';
import { ThemePreference, defaultProvider, screencastManager, themeManager, type ActionItem } from '@immich/ui';
import {
  mdiAccountMultipleOutline,
  mdiAccountOutline,
  mdiArchiveArrowDownOutline,
  mdiBookshelf,
  mdiCog,
  mdiContentDuplicate,
  mdiCrosshairsGps,
  mdiFolderOutline,
  mdiHeartOutline,
  mdiImageAlbum,
  mdiImageMultipleOutline,
  mdiImageSizeSelectLarge,
  mdiKeyboard,
  mdiLink,
  mdiLockOutline,
  mdiMagnify,
  mdiMapMarkerOutline,
  mdiMapOutline,
  mdiServer,
  mdiStateMachine,
  mdiSync,
  mdiTagMultipleOutline,
  mdiThemeLightDark,
  mdiToolboxOutline,
  mdiTrashCanOutline,
  mdiWrench,
} from '@mdi/js';
import type { MessageFormatter } from 'svelte-i18n';
import { goto } from '$app/navigation';
import { page } from '$app/state';

export const getPagesProvider = ($t: MessageFormatter) => {
  const adminPages: ActionItem[] = [
    {
      title: $t('admin.user_management'),
      description: $t('admin.users_page_description'),
      icon: mdiAccountMultipleOutline,
      href: Route.users(),
    },
    {
      title: $t('admin.system_settings'),
      description: $t('admin.settings_page_description'),
      icon: mdiCog,
      href: Route.systemSettings(),
    },
    {
      title: $t('admin.queues'),
      description: $t('admin.queues_page_description'),
      icon: mdiSync,
      href: Route.queues(),
    },
    {
      title: $t('external_libraries'),
      description: $t('admin.external_libraries_page_description'),
      icon: mdiBookshelf,
      href: Route.libraries(),
    },
    {
      title: $t('server_stats'),
      description: $t('admin.server_stats_page_description'),
      icon: mdiServer,
      href: Route.systemStatistics(),
    },
    {
      title: $t('admin.maintenance_settings'),
      description: $t('admin.maintenance_settings_description'),
      icon: mdiWrench,
      href: Route.systemMaintenance(),
    },
  ].map((route) => ({ ...route, $if: () => authManager.authenticated && authManager.user.isAdmin }));

  const userPages: ActionItem[] = [
    {
      title: $t('photos'),
      icon: mdiImageMultipleOutline,
      href: Route.photos(),
    },
    {
      title: $t('explore'),
      icon: mdiMagnify,
      href: Route.explore(),
      $if: () => authManager.authenticated,
    },

    {
      title: $t('map'),
      icon: mdiMapOutline,
      href: Route.map(),
      $if: () => authManager.authenticated && readPreloadedQuery(getUserConfigQuery()).map.enabled,
    },
    {
      title: $t('people'),
      description: $t('people_feature_description'),
      icon: mdiAccountOutline,
      href: Route.people(),
      $if: () => authManager.authenticated && authManager.preferences.people.enabled,
    },
    {
      title: $t('places'),
      icon: mdiMapMarkerOutline,
      href: Route.places(),
    },
    {
      title: $t('shared_links'),
      icon: mdiLink,
      href: Route.sharedLinks(),
      $if: () => authManager.authenticated && authManager.preferences.sharedLinks.enabled,
    },
    {
      title: $t('recently_added'),
      icon: mdiMagnify,
      href: Route.recentlyAdded(),
      $if: () => authManager.authenticated,
    },
    {
      title: $t('sharing'),
      icon: mdiAccountMultipleOutline,
      href: Route.sharing(),
      $if: () => authManager.authenticated,
    },
    {
      title: $t('favorites'),
      icon: mdiHeartOutline,
      href: Route.favorites(),
      $if: () => authManager.authenticated,
    },
    {
      title: $t('albums'),
      description: $t('albums_feature_description'),
      icon: mdiImageAlbum,
      href: Route.albums(),
      $if: () => authManager.authenticated,
    },
    {
      title: $t('tags'),
      description: $t('tag_feature_description'),
      icon: mdiTagMultipleOutline,
      href: Route.tags(),
      $if: () => authManager.authenticated && authManager.preferences.tags.enabled,
    },
    {
      title: $t('folders'),
      description: $t('folders_feature_description'),
      icon: mdiFolderOutline,
      href: Route.folders(),
      $if: () => authManager.authenticated && authManager.preferences.folders.enabled,
    },
    {
      title: $t('utilities'),
      icon: mdiToolboxOutline,
      href: Route.utilities(),
      $if: () => authManager.authenticated,
    },
    {
      title: $t('archive'),
      icon: mdiArchiveArrowDownOutline,
      href: Route.archive(),
      $if: () => authManager.authenticated,
    },
    {
      title: $t('locked_folder'),
      icon: mdiLockOutline,
      href: Route.locked(),
      $if: () => authManager.authenticated,
    },
    {
      title: $t('trash'),
      icon: mdiTrashCanOutline,
      href: Route.trash(),
      $if: () => authManager.authenticated && readPreloadedQuery(getUserConfigQuery()).trash.enabled,
    },
    {
      title: $t('admin.user_settings'),
      icon: mdiCog,
      href: Route.userSettings(),
      $if: () => authManager.authenticated,
    },
  ].map((route) => ({ $if: () => authManager.authenticated, ...route }));

  const utilityPages: ActionItem[] = [
    {
      title: $t('review_duplicates'),
      icon: mdiContentDuplicate,
      href: Route.duplicatesUtility(),
    },
    {
      title: $t('review_large_files'),
      icon: mdiImageSizeSelectLarge,
      href: Route.largeFileUtility(),
    },
    {
      title: $t('manage_geolocation'),
      icon: mdiCrosshairsGps,
      href: Route.geolocationUtility(),
    },
    {
      title: $t('workflows'),
      icon: mdiStateMachine,
      href: Route.workflows(),
    },
  ].map((route) => ({ ...route, $if: () => authManager.authenticated }));

  return defaultProvider({ name: $t('page'), actions: [...userPages, ...utilityPages, ...adminPages] });
};

const getMyImmichLink = () => {
  return new URL(page.url.pathname + page.url.search, 'https://my.immich.app');
};

export const getSettingsProvider = ($t: MessageFormatter) => {
  const settings: ActionItem[] = [
    {
      title: $t('theme'),
      description: $t('toggle_theme_description'),
      icon: mdiThemeLightDark,
      onAction: () => themeManager.toggle(),
      shortcuts: { shift: true, key: 't' },
    },
    {
      title: $t('system_theme'),
      description: $t('system_theme_command_description', {
        values: { value: themeManager.prefersDark ? $t('dark') : $t('light') },
      }),
      icon: mdiThemeLightDark,
      onAction: () => themeManager.setPreference(ThemePreference.System),
    },
    {
      title: $t('screencast_mode_title'),
      description: $t('screencast_mode_description'),
      icon: mdiKeyboard,
      onAction: () => screencastManager.toggle(),
    },
    {
      title: $t('my_immich_title'),
      description: $t('my_immich_description'),
      onAction: () => copyToClipboard(getMyImmichLink().href),
      shortcuts: { ctrl: true, shift: true, key: 'm' },
    },
  ];

  return defaultProvider({ name: $t('command'), actions: settings });
};
