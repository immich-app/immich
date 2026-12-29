import { defineMiddleware } from 'astro:middleware';
import { version } from './release.mjs';

export const onRequest = defineMiddleware(async (_, next) => {
  const response = await next();
  if (version === 'Next' || !response.headers.get('content-type')?.match(/^text\/(html|markdown)/)) return response;

  const content = await response.text();
  const downloads = 'https://github.com/immich-app/immich/releases/';
  return new Response(
    content.replaceAll(downloads + 'latest/download/', downloads + 'download/' + version + '/'),
    response,
  );
});
