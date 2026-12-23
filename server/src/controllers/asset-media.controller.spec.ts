import request from 'supertest';
import { AssetMediaController } from 'src/controllers/asset-media.controller.js';
import { AssetMediaStatus } from 'src/dtos/asset-media-response.dto.js';
import { AssetMediaSize } from 'src/dtos/asset-media.dto.js';
import { AssetMetadataKey } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { AssetMediaService } from 'src/services/asset-media.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, automock, controllerSetup, mockBaseService } from 'test/utils.js';

const makeUploadDto = (options?: { omit: string }): Record<string, any> => {
  const dto: Record<string, any> = {
    fileCreatedAt: new Date().toISOString(),
    fileModifiedAt: new Date().toISOString(),
    isFavorite: 'false',
  };

  const omit = options?.omit;
  if (omit) {
    delete dto[omit];
  }

  return dto;
};

describe(AssetMediaController.name, () => {
  let ctx: ControllerContext;
  const assetData = Buffer.from('123');
  const filename = 'example.png';
  const service = mockBaseService(AssetMediaService);

  beforeAll(async () => {
    ctx = await controllerSetup(AssetMediaController, [
      { provide: LoggingRepository, useValue: automock(LoggingRepository, { strict: false }) },
      { provide: AssetMediaService, useValue: service },
    ]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    service.uploadAsset.mockResolvedValue({ status: AssetMediaStatus.DUPLICATE, id: factory.uuid() });

    ctx.reset();
  });

  describe('POST /assets', () => {
    it('should accept metadata', async () => {
      const mobileMetadata = { key: AssetMetadataKey.MobileApp, value: { iCloudId: '123' } };
      const { status } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field({
          ...makeUploadDto(),
          metadata: JSON.stringify([mobileMetadata]),
        });

      expect(service.uploadAsset).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ metadata: [mobileMetadata] }),
        expect.objectContaining({ originalName: 'example.png' }),
        undefined,
      );

      expect(status).toBe(200);
    });

    it('should handle invalid metadata json', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field({
          ...makeUploadDto(),
          metadata: 'not-a-string-string',
        });

      expect(status).toBe(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['metadata'], message: 'Invalid input: expected JSON string, received string' },
        ]),
      );
    });

    it('should require `assetData`', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('sidecarData', assetData, 'example.xmp')
        .field(makeUploadDto());
      expect(status).toBe(400);
      expect(body).toEqual(expect.objectContaining({ message: 'Field(s) assetData should not be empty' }));
      expect(service.uploadAsset).not.toHaveBeenCalled();
    });

    it('should require `fileCreatedAt`', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field({ ...makeUploadDto({ omit: 'fileCreatedAt' }) });
      expect(status).toBe(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['fileCreatedAt'], message: 'Invalid input: expected ISO 8601 datetime string, received undefined' },
        ]),
      );
    });

    it('should require `fileModifiedAt`', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field(makeUploadDto({ omit: 'fileModifiedAt' }));
      expect(status).toBe(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['fileModifiedAt'], message: 'Invalid input: expected ISO 8601 datetime string, received undefined' },
        ]),
      );
    });

    it('should accept a non-UTC timezone offset', async () => {
      const fileCreatedAt = '2026-05-28T19:51:20.555+02:00';
      const { status } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field({ ...makeUploadDto(), fileCreatedAt });

      expect(status).toBe(200);
      expect(service.uploadAsset).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({
          fileCreatedAt: new Date(fileCreatedAt),
        }),
        expect.objectContaining({ originalName: 'example.png' }),
        undefined,
      );
    });

    it('should reject a timezone-less datetime', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field({ ...makeUploadDto(), fileCreatedAt: '2026-05-28T19:51:20.555706' });

      expect(status).toBe(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['fileCreatedAt'], message: 'Invalid input: expected ISO 8601 datetime string, received string' },
        ]),
      );
    });

    it('should throw if `isFavorite` is not a boolean', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field({ ...makeUploadDto(), isFavorite: 'not-a-boolean' });
      expect(status).toBe(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['isFavorite'], message: 'Invalid option: expected one of "true"|"false"' },
        ]),
      );
    });

    it('should throw if `visibility` is not an enum', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/assets')
        .attach('assetData', assetData, filename)
        .field({ ...makeUploadDto(), visibility: 'not-an-option' });
      expect(status).toBe(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['visibility'], message: expect.stringContaining('Invalid option: expected one of') },
        ]),
      );
    });

    // TODO figure out how to deal with `sendFile`

    // TODO figure out how to deal with `sendFile`
    describe('GET /assets/:id/thumbnail', () => {
      it('should reject size=original', async () => {
        const { status } = await request(ctx.getHttpServer()).get(`/assets/${factory.uuid()}/thumbnail?size=original`);
        expect(status).toBe(400);
        expect(service.viewThumbnail).not.toHaveBeenCalled();
      });

      it('should allow cross-origin embedding with a session key', async () => {
        ctx.authenticate.mockResolvedValue(factory.auth({ session: { explicit: true } }));
        service.viewThumbnail.mockResolvedValue({ targetSize: AssetMediaSize.PREVIEW });

        const { status, headers } = await request(ctx.getHttpServer()).get(`/assets/${factory.uuid()}/thumbnail`);

        expect(status).toBe(302);
        expect(headers['cross-origin-resource-policy']).toBe('cross-origin');
      });

      it('should allow cross-origin embedding with a shared link', async () => {
        ctx.authenticate.mockResolvedValue(factory.auth({ sharedLink: {} }));
        service.viewThumbnail.mockResolvedValue({ targetSize: AssetMediaSize.PREVIEW });

        const { status, headers } = await request(ctx.getHttpServer()).get(`/assets/${factory.uuid()}/thumbnail`);

        expect(status).toBe(302);
        expect(headers['cross-origin-resource-policy']).toBe('cross-origin');
      });

      it('should allow cross-origin embedding with an api key', async () => {
        ctx.authenticate.mockResolvedValue(factory.auth({ apiKey: {} }));
        service.viewThumbnail.mockResolvedValue({ targetSize: AssetMediaSize.PREVIEW });

        const { status, headers } = await request(ctx.getHttpServer()).get(`/assets/${factory.uuid()}/thumbnail`);

        expect(status).toBe(302);
        expect(headers['cross-origin-resource-policy']).toBe('cross-origin');
      });

      it('should not allow cross-origin embedding with a session cookie', async () => {
        ctx.authenticate.mockResolvedValue(factory.auth({ session: { explicit: false } }));
        service.viewThumbnail.mockResolvedValue({ targetSize: AssetMediaSize.PREVIEW });

        const { status, headers } = await request(ctx.getHttpServer()).get(`/assets/${factory.uuid()}/thumbnail`);

        expect(status).toBe(302);
        expect(headers['cross-origin-resource-policy']).toBeUndefined();
      });

      it('should allow Cast to follow a redirect', async () => {
        ctx.authenticate.mockResolvedValue(factory.auth({ session: { explicit: true } }));
        service.viewThumbnail.mockResolvedValue({ targetSize: 'original' });
        const { status, headers } = await request(ctx.getHttpServer())
          .get(`/assets/${factory.uuid()}/thumbnail`)
          .query({ size: AssetMediaSize.PREVIEW, sessionKey: 'cast-token' });

        expect(status).toBe(302);
        expect(headers['access-control-allow-origin']).toBe('*');
        expect(headers['cross-origin-resource-policy']).toBe('cross-origin');
        expect(headers.location).toBe('original?sessionKey=cast-token');
      });

      it('should not add CORS headers with a session cookie', async () => {
        ctx.authenticate.mockResolvedValue(factory.auth({ session: { explicit: false } }));
        service.viewThumbnail.mockResolvedValue({ targetSize: 'original' });
        const { headers } = await request(ctx.getHttpServer()).get(`/assets/${factory.uuid()}/thumbnail?size=preview`);
        expect(headers['access-control-allow-origin']).toBeUndefined();
        expect(headers['cross-origin-resource-policy']).toBeUndefined();
      });
    });
  });
});
