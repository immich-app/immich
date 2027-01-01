import request from 'supertest';
import { AlbumController } from 'src/controllers/album.controller.js';
import { AlbumService } from 'src/services/album.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(AlbumController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(AlbumService);

  beforeAll(async () => {
    ctx = await controllerSetup(AlbumController, [{ provide: AlbumService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('GET /albums', () => {
    it('should reject an invalid shared param', async () => {
      const { status, body } = await request(ctx.getHttpServer()).get('/albums?isShared=invalid');
      expect(status).toEqual(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['isShared'], message: 'Invalid option: expected one of "true"|"false"' },
        ]),
      );
    });

    it('should reject an invalid assetId param', async () => {
      const { status, body } = await request(ctx.getHttpServer()).get('/albums?assetId=invalid');
      expect(status).toEqual(400);
      expect(body).toEqual(factory.responses.validationError([{ path: ['assetId'], message: 'Invalid UUID' }]));
    });
  });

  describe('POST /albums', () => {
    it.each([null, ''])('should store %j as a null description', async (description) => {
      const { status } = await request(ctx.getHttpServer()).post('/albums').send({ albumName: 'test', description });
      expect(status).toEqual(201);
      expect(service.create).toHaveBeenCalledWith(undefined, { albumName: 'test', description: null });
    });
  });

  describe('GET /albums/:id/contributions', () => {
    it('should reject an invalid album id', async () => {
      const { status, body } = await request(ctx.getHttpServer()).get('/albums/invalid/contributions');
      expect(status).toEqual(400);
      expect(body).toEqual(factory.responses.validationError([{ path: ['id'], message: 'Invalid UUID' }]));
      expect(service.getContributions).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /albums/:id', () => {
    it.each([null, ''])('should store %j as a null description', async (description) => {
      const id = factory.uuid();
      const { status } = await request(ctx.getHttpServer()).patch(`/albums/${id}`).send({ description });
      expect(status).toEqual(200);
      expect(service.update).toHaveBeenCalledWith(undefined, id, { description: null });
    });
  });
});
