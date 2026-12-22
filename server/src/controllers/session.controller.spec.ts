import request from 'supertest';
import { SessionController } from 'src/controllers/session.controller.js';
import { Permission } from 'src/enum.js';
import { SessionService } from 'src/services/session.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(SessionController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(SessionService);

  beforeAll(async () => {
    ctx = await controllerSetup(SessionController, [{ provide: SessionService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('POST /sessions', () => {
    it.each([null, ''])('should store %j as an empty device type and OS', async (value) => {
      const { status } = await request(ctx.getHttpServer())
        .post('/sessions')
        .send({ deviceType: value, deviceOS: value });
      expect(status).toEqual(201);
      expect(service.create).toHaveBeenCalledWith(undefined, { deviceType: '', deviceOS: '' });
    });

    it('should accept permissions', async () => {
      const { status } = await request(ctx.getHttpServer())
        .post('/sessions')
        .send({ permissions: [Permission.AssetView] });
      expect(status).toEqual(201);
      expect(service.create).toHaveBeenCalledWith(undefined, { permissions: [Permission.AssetView] });
    });

    it('should not accept an empty list of permissions', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/sessions').send({ permissions: [] });
      expect(status).toEqual(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: ['permissions'], message: 'Too small: expected array to have >=1 items' },
        ]),
      );
    });
  });
});
