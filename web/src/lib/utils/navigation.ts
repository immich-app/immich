import { assetCacheManager } from '#lib/managers/AssetCacheManager.svelte.ts';
import { historyManager } from '#lib/managers/history-manager.ts';
import { Route } from '#lib/route.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { RouteId } from '$app/types';

export type AssetGridRouteSearchParams = {
  at: string | null | undefined;
};

const isPhotosRoute = (route?: string | null) => !!route?.startsWith('/(user)/photos/[[assetId=id]]');
const isSharedLinkSlugRoute = (route?: string | null) => !!route?.startsWith('/(user)/s/[slug]');
export const isSharedLinkRoute = (route?: string | null) =>
  !!route?.startsWith('/(user)/share/[key]') || isSharedLinkSlugRoute(route);
export const isAlbumsRoute = (route?: string | null) => !!route?.startsWith('/(user)/albums/[albumId=id]');
export const isLockedFolderRoute = (route?: string | null) => !!route?.startsWith('/(user)/locked');

export const isAssetViewerRoute = (
  target?: { route?: { id?: RouteId | null }; params?: Record<string, string> | null } | null,
) => !!(target?.route?.id?.endsWith('/[[assetId=id]]') && 'assetId' in (target?.params || {}));

export function getAssetInfoFromParam({ assetId, slug, key }: { assetId?: string; key?: string; slug?: string }) {
  return assetId ? assetCacheManager.getAsset({ id: assetId, slug, key }, false) : undefined;
}

export function currentUrlWithoutAsset() {
  // This contains special casing for the /photos/:assetId route, which hangs directly
  // off / instead of a subpath, unlike every other asset-containing route.
  if (isPhotosRoute(page.route.id)) {
    return Route.photos() + page.url.search;
  }
  return isSharedLinkSlugRoute(page.route.id)
    ? Route.viewSharedLink({ slug: page.data.slug, key: page.data.key }) + page.url.search
    : page.url.pathname.replace(/(\/photos.*)$/, '') + page.url.search;
}

export function currentUrlReplaceAssetId(assetId: string) {
  const params = new URLSearchParams(page.url.search);
  // always remove the assetGridScrollTargetParams
  params.delete('at');
  const paramsString = params.toString();
  const searchparams = paramsString === '' ? '' : '?' + params.toString();
  // this contains special casing for the /photos/:assetId photos route, which hangs directly
  // off / instead of a subpath, unlike every other asset-containing route.
  return isPhotosRoute(page.route.id)
    ? `${Route.viewAsset({ id: assetId })}${searchparams}`
    : `${page.url.pathname.replace(/\/photos\/[^/]+$/, '')}/photos/${assetId}${searchparams}`;
}

export async function navigate({ assetId }: { assetId: string }) {
  const next = currentUrlReplaceAssetId(assetId);
  if (next !== page.url.pathname + page.url.search + page.url.hash) {
    await goto(next, { replace: isAssetViewerRoute(page) });
  }
}

export function closeAssetViewer(at?: string) {
  const parent = new URL(currentUrlWithoutAsset(), page.url.href);
  if (at) {
    parent.searchParams.set('at', at);
  }

  if (isAssetViewerRoute(page)) {
    historyManager.back(parent.href);
  } else if (at) {
    void goto(parent, { replace: true });
  }
}

export const setQueryValue = async (queryKey: string, queryValue: string) => {
  const url = location.href;
  const urlObject = new URL(url);
  urlObject.searchParams.set(queryKey, queryValue);
  await goto(urlObject, { reset: false });
};
