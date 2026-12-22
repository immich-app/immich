import request from 'supertest';
import { AssetCommentController } from 'src/controllers/asset-comment.controller.js';
import { AssetCommentService } from 'src/services/asset-comment.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, automock, controllerSetup } from 'test/utils.js';

describe(AssetCommentController.name, () => {
  let ctx: ControllerContext;
  const service = automock(AssetCommentService, { strict: false });

  beforeAll(async () => {
    ctx = await controllerSetup(AssetCommentController, [{ provide: AssetCommentService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('GET /assets/:id/comments', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer()).get(`/assets/${factory.uuid()}/comments`);
      expect(ctx.authenticate).toHaveBeenCalled();
    });

    it('should reject an invalid asset id', async () => {
      const { status, body } = await request(ctx.getHttpServer()).get('/assets/123/comments');
      expect(status).toEqual(400);
      expect(body).toEqual(factory.responses.validationError([{ path: ['id'], message: 'Invalid UUID' }]));
    });

    it('should list comments', async () => {
      const id = factory.uuid();
      service.getAll.mockResolvedValue([]);
      const { status } = await request(ctx.getHttpServer()).get(`/assets/${id}/comments`);
      expect(status).toEqual(200);
      expect(service.getAll).toHaveBeenCalledWith(undefined, id);
    });
  });

  describe('POST /assets/:id/comments', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer()).post(`/assets/${factory.uuid()}/comments`).send({ comment: 'hi' });
      expect(ctx.authenticate).toHaveBeenCalled();
    });

    it('should reject an empty comment', async () => {
      const { status } = await request(ctx.getHttpServer())
        .post(`/assets/${factory.uuid()}/comments`)
        .send({ comment: ' '.repeat(3) });
      expect(status).toEqual(400);
      expect(service.create).not.toHaveBeenCalled();
    });

    it('should reject a missing comment', async () => {
      const { status } = await request(ctx.getHttpServer()).post(`/assets/${factory.uuid()}/comments`).send({});
      expect(status).toEqual(400);
      expect(service.create).not.toHaveBeenCalled();
    });

    it('should trim the comment', async () => {
      const id = factory.uuid();
      const { status } = await request(ctx.getHttpServer())
        .post(`/assets/${id}/comments`)
        .send({ comment: '  hello  ' });
      expect(status).toEqual(201);
      expect(service.create).toHaveBeenCalledWith(undefined, id, { comment: 'hello' });
    });
  });

  describe('DELETE /assets/:id/comments/:commentId', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer()).delete(`/assets/${factory.uuid()}/comments/${factory.uuid()}`);
      expect(ctx.authenticate).toHaveBeenCalled();
    });

    it('should reject an invalid comment id', async () => {
      const { status, body } = await request(ctx.getHttpServer()).delete(`/assets/${factory.uuid()}/comments/123`);
      expect(status).toEqual(400);
      expect(body).toEqual(factory.responses.validationError([{ path: ['commentId'], message: 'Invalid UUID' }]));
    });

    it('should delete a comment', async () => {
      const id = factory.uuid();
      const commentId = factory.uuid();
      const { status } = await request(ctx.getHttpServer()).delete(`/assets/${id}/comments/${commentId}`);
      expect(status).toEqual(204);
      expect(service.delete).toHaveBeenCalledWith(undefined, id, commentId);
    });
  });
});
