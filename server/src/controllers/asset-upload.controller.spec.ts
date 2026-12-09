import request from 'supertest';
import { AssetUploadController } from 'src/controllers/asset-upload.controller.js';
import { Permission } from 'src/enum.js';
import { AssetUploadService } from 'src/services/asset-upload.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

const body = Buffer.from('test');
const assetData =
  'filename="test-image.jpg", file-created-at="2025-01-02T00:00:00.000Z", file-modified-at="2025-01-01T00:00:00.000Z"';

const validPost: Record<string, string> = {
  'upload-draft-interop-version': '11',
  'x-immich-asset-data': assetData,
  'repr-digest': 'sha=:qUqP5cyxm6YcTAhz05Hph5gvu9M=:',
  'upload-complete': '?1',
};

const validPatch: Record<string, string> = {
  'upload-draft-interop-version': '11',
  'upload-offset': '0',
  'upload-complete': '?0',
};

const without = (headers: Record<string, string>, name: string) =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name));

describe(AssetUploadController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(AssetUploadService);
  const uploadId = factory.uuid();

  beforeAll(async () => {
    ctx = await controllerSetup(AssetUploadController, [{ provide: AssetUploadService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    service.startUpload.mockImplementation((_, __, res) => {
      res.send();
      return Promise.resolve();
    });
    ctx.reset();
  });

  it.each([
    ['post', '/uploads'],
    ['patch', `/uploads/${uploadId}`],
    ['delete', '/uploads/invalid-uuid'],
    ['get', `/uploads/${uploadId}`],
  ] as const)('should require upload permission and validate %s %s', async (method, path) => {
    const { status } = await request(ctx.getHttpServer())[method](path);

    expect(status).toBe(400);
    expect(ctx.authenticate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ permission: Permission.AssetUpload }),
      }),
    );
  });

  describe('POST /upload', () => {
    it.each([
      [{ 'upload-complete': '?1;foo=bar' }, { version: 11, isComplete: true }],
      [{ 'upload-complete': '?0' }, { version: 11, isComplete: false }],
      [{ 'upload-complete': 'true' }, { version: undefined, isComplete: true }],
      [
        { 'upload-draft-interop-version': '3', 'upload-complete': '?0' },
        { version: undefined, isComplete: true },
      ],
      [
        {
          'x-immich-asset-data':
            'filename=%"%c3%a9t%c3%a9.jpg", file-created-at="2025-01-02T00:00:00.000Z", file-modified-at="2025-01-01T00:00:00.000Z"',
        },
        { assetData: { originalFileName: 'été.jpg' } },
      ],
    ])('should parse %o as %o', async (headers, expected) => {
      await request(ctx.getHttpServer())
        .post('/uploads')
        .set({ ...validPost, ...headers })
        .send(body);

      expect(service.startUpload.mock.lastCall?.[3]).toMatchObject(expected);
    });

    it.each([
      ['a missing asset data header', without(validPost, 'x-immich-asset-data')],
      ['a missing digest', without(validPost, 'repr-digest')],
      ['an invalid digest', { ...validPost, 'repr-digest': 'invalid-format' }],
      [
        'asset data without a filename',
        {
          ...validPost,
          'x-immich-asset-data':
            'file-created-at="2025-01-02T00:00:00.000Z", file-modified-at="2025-01-01T00:00:00.000Z"',
        },
      ],
    ])('should reject %s', async (_, headers) => {
      const { status } = await request(ctx.getHttpServer()).post('/uploads').set(headers).send(body);

      expect(status).toBe(400);
    });
  });

  describe('PATCH /upload/:id', () => {
    it.each([
      ['a missing version', without(validPatch, 'upload-draft-interop-version'), 400],
      ['an unsupported version', { ...validPatch, 'upload-draft-interop-version': '12' }, 400],
      ['a missing offset', without(validPatch, 'upload-offset'), 400],
      ['a negative offset', { ...validPatch, 'upload-offset': '-50' }, 400],
      ['a missing Upload-Complete', without(validPatch, 'upload-complete'), 400],
      ['a content coding', { ...validPatch, 'content-encoding': 'gzip' }, 415],
    ])('should reject %s with Upload-Complete: ?0', async (_, headers, expected) => {
      const { status, headers: response } = await request(ctx.getHttpServer())
        .patch(`/uploads/${uploadId}`)
        .set(headers)
        .send(body);

      expect(status).toBe(expected);
      expect(response['upload-complete']).toBe('?0');
    });

    it('should validate UUID parameter', async () => {
      const { status } = await request(ctx.getHttpServer()).patch('/uploads/invalid-uuid').set(validPatch).send(body);

      expect(status).toBe(400);
    });

    it('should require Content-Length', async () => {
      const pending = request(ctx.getHttpServer()).patch(`/uploads/${uploadId}`).set(validPatch);
      pending.write(body);
      const { status } = await pending;

      expect(status).toBe(411);
    });
  });
});
