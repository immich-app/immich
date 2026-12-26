import { Injectable, NotAcceptableException } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { escape } from 'lodash-es';
import { readFileSync } from 'node:fs';
import { AssetType } from 'src/enum.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { AuthService } from 'src/services/auth.service.js';
import { SharedLinkService } from 'src/services/shared-link.service.js';
import { OpenGraphTags } from 'src/utils/misc.js';

export const render = (index: string, meta: OpenGraphTags) => {
  const [title, description, thumbUrl, mediaUrl, type, width, height] = [
    meta.title,
    meta.description,
    meta.thumbUrl,
    meta.mediaUrl,
    meta.type,
    meta.width,
    meta.height,
  ].map((item) => (item ? escape(item) : ''));

  const isVideo = type === AssetType.Video && Boolean(mediaUrl);
  const isHttps = mediaUrl.startsWith('https://');

  const tags = `
    <meta name="description" content="${description}" />

    <!-- Facebook Meta Tags -->
    <meta property="og:type" content="${isVideo ? 'video.other' : 'website'}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    ${thumbUrl ? `<meta property="og:image" content="${thumbUrl}" />` : ''}
    ${
      isVideo
        ? `
    <meta property="og:video" content="${mediaUrl}" />
    ${isHttps ? `<meta property="og:video:secure_url" content="${mediaUrl}" />` : ''}
    <meta property="og:video:type" content="video/mp4" />
    ${width ? `<meta property="og:video:width" content="${width}" />` : ''}
    ${height ? `<meta property="og:video:height" content="${height}" />` : ''}`
        : ''
    }

    <!-- Twitter Meta Tags -->
    <meta name="twitter:card" content="${isVideo ? 'player' : 'summary_large_image'}" />
    ${
      isVideo
        ? `
    <meta name="twitter:player" content="${mediaUrl}" />
    ${width ? `<meta name="twitter:player:width" content="${width}" />` : ''}
    ${height ? `<meta name="twitter:player:height" content="${height}" />` : ''}`
        : ''
    }
  `;

  return index.replace('<!-- metadata:tags -->', () => tags);
};

@Injectable()
export class ApiService {
  constructor(
    private authService: AuthService,
    private sharedLinkService: SharedLinkService,
    private configRepository: ConfigRepository,
    private logger: LoggingRepository,
  ) {
    this.logger.setContext(ApiService.name);
  }

  ssr(excludePaths: string[]) {
    const { resourcePaths } = this.configRepository.getEnv();

    let index = '';
    try {
      index = readFileSync(resourcePaths.web.indexHtml).toString();
    } catch {
      this.logger.warn(`Unable to open ${resourcePaths.web.indexHtml}, skipping SSR.`);
    }

    return async (request: Request, res: Response, next: NextFunction) => {
      const method = request.method.toLowerCase();
      if (
        request.url.startsWith('/api') ||
        (method !== 'get' && method !== 'head') ||
        excludePaths.some((item) => request.url.startsWith(item))
      ) {
        return next();
      }

      const responseType = request.accepts('text/html');
      if (!responseType) {
        throw new NotAcceptableException(
          `The route ${request.path} was requested as ${request.header('accept')}, but only returns text/html`,
        );
      }

      let status = 200;
      let html = index;

      const defaultDomain = request.host ? `${request.protocol}://${request.host}` : undefined;

      let meta: OpenGraphTags | null = null;

      const shareKey = /^\/share\/(.+)$/.exec(request.url);
      if (shareKey) {
        try {
          const key = shareKey[1];
          const auth = await this.authService.validateSharedLinkKey(key);
          meta = await this.sharedLinkService.getMetadataTags(auth, defaultDomain);
        } catch {
          status = 404;
        }
      }

      const shareSlug = /^\/s\/(.+)$/.exec(request.url);
      if (shareSlug) {
        try {
          const slug = shareSlug[1];
          const auth = await this.authService.validateSharedLinkSlug(slug);
          meta = await this.sharedLinkService.getMetadataTags(auth, defaultDomain);
        } catch {
          status = 404;
        }
      }

      if (meta) {
        html = render(index, meta);
      }

      res.status(status).type(responseType).header('Cache-Control', 'no-store').send(html);
    };
  }
}
