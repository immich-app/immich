export const latest = 'https://docs.immich.app';
export const next = 'https://docs.main.preview.immich.app';

export function destinations(path, archives = []) {
  return [{ label: 'Next', url: next }, { label: 'Latest', url: latest }, ...archives].map(
    ({ label, url, rootPath = '' }) => ({
      label,
      url: new URL(url).origin + rootPath + path,
    }),
  );
}
