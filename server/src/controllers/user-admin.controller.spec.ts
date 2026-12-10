import request from 'supertest';
import { UserAdminController } from 'src/controllers/user-admin.controller.js';
import { UserAdminCreateDto } from 'src/dtos/user.dto.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { UserAdminService } from 'src/services/user-admin.service.js';
import { errorDto } from 'test/medium/responses.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, automock, controllerSetup, mockBaseService } from 'test/utils.js';

describe(UserAdminController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(UserAdminService);

  beforeAll(async () => {
    ctx = await controllerSetup(UserAdminController, [
      { provide: LoggingRepository, useValue: automock(LoggingRepository, { strict: false }) },
      { provide: UserAdminService, useValue: service },
    ]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('POST /admin/users', () => {
    it('should not allow an empty password', async () => {
      const { status } = await request(ctx.getHttpServer())
        .post(`/admin/users`)
        .send({ name: 'Test user', email: 'test@immich.cloud', password: '' });
      expect(status).toBe(400);
      expect(service.create).not.toHaveBeenCalled();
    });

    it('should allow omitting the password', async () => {
      await request(ctx.getHttpServer()).post(`/admin/users`).send({ name: 'Test user', email: 'test@immich.cloud' });
      expect(service.create).toHaveBeenCalledWith(expect.not.objectContaining({ password: expect.anything() }));
    });

    it('should allow a null pinCode', async () => {
      await request(ctx.getHttpServer()).post(`/admin/users`).send({
        name: 'Test user',
        email: 'test@immich.cloud',
        password: 'password',
        pinCode: null,
      });
      expect(service.create).toHaveBeenCalledWith(expect.objectContaining({ pinCode: null }));
    });

    it('should allow a null avatarColor', async () => {
      await request(ctx.getHttpServer()).post(`/admin/users`).send({
        name: 'Test user',
        email: 'test@immich.cloud',
        password: 'password',
        avatarColor: null,
      });
      expect(service.create).toHaveBeenCalledWith(expect.objectContaining({ avatarColor: null }));
    });

    for (const [key, message] of [
      ['password', 'Invalid input: expected string, received null'],
      ['email', 'Invalid input: expected email, received object'],
      ['shouldChangePassword', 'Invalid input: expected boolean, received null'],
      ['notify', 'Invalid input: expected boolean, received null'],
    ] as const) {
      it(`should not allow null ${key}`, async () => {
        const { status, body } = await request(ctx.getHttpServer())
          .post(`/admin/users`)
          .set('Authorization', `Bearer token`)
          .send({ email: 'user@immich.app', password: 'test', name: 'Test User', [key]: null });
        expect(status).toBe(400);
        expect(body).toEqual(errorDto.validationError([{ path: [key], message }]));
      });
    }

    it.each([null, ''])('should store %j as an empty name', async (name) => {
      const { status } = await request(ctx.getHttpServer())
        .post(`/admin/users`)
        .send({ email: 'user@immich.app', password: 'test', name });
      expect(status).toBe(201);
      expect(service.create).toHaveBeenCalledWith({ email: 'user@immich.app', password: 'test', name: '' });
    });

    it(`should not allow decimal quota`, async () => {
      const dto: UserAdminCreateDto = {
        email: 'user@immich.app',
        password: 'test',
        name: 'Test User',
        quotaSizeInBytes: 1.2,
      };

      const { status, body } = await request(ctx.getHttpServer())
        .post(`/admin/users`)
        .set('Authorization', `Bearer token`)
        .send(dto);
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['quotaSizeInBytes'], message: 'Invalid input: expected int, received number' },
        ]),
      );
    });
  });

  describe('PUT /admin/users/:id', () => {
    it('should not allow an empty password', async () => {
      const { status } = await request(ctx.getHttpServer())
        .put(`/admin/users/${factory.uuid()}`)
        .send({ password: '' });
      expect(status).toBe(400);
      expect(service.update).not.toHaveBeenCalled();
    });

    it(`should not allow decimal quota`, async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .put(`/admin/users/${factory.uuid()}`)
        .set('Authorization', `Bearer token`)
        .send({ quotaSizeInBytes: 1.2 });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['quotaSizeInBytes'], message: 'Invalid input: expected int, received number' },
        ]),
      );
    });

    it.each([null, ''])('should store %j as an empty name', async (name) => {
      const id = factory.uuid();
      const { status } = await request(ctx.getHttpServer()).put(`/admin/users/${id}`).send({ name });
      expect(status).toBe(200);
      expect(service.update).toHaveBeenCalledWith(undefined, id, { name: '' });
    });

    it('should allow a null pinCode', async () => {
      const id = factory.uuid();
      await request(ctx.getHttpServer()).put(`/admin/users/${id}`).send({ pinCode: null });
      expect(service.update).toHaveBeenCalledWith(undefined, id, expect.objectContaining({ pinCode: null }));
    });

    it('should allow a null avatarColor', async () => {
      const id = factory.uuid();
      await request(ctx.getHttpServer()).put(`/admin/users/${id}`).send({ avatarColor: null });
      expect(service.update).toHaveBeenCalledWith(undefined, id, expect.objectContaining({ avatarColor: null }));
    });

    for (const [key, message] of [
      ['password', 'Invalid input: expected string, received null'],
      ['email', 'Invalid input: expected email, received object'],
      ['shouldChangePassword', 'Invalid input: expected boolean, received null'],
    ] as const) {
      it(`should not allow null ${key}`, async () => {
        const { status, body } = await request(ctx.getHttpServer())
          .put(`/admin/users/${factory.uuid()}`)
          .set('Authorization', `Bearer token`)
          .send({ [key]: null });
        expect(status).toBe(400);
        expect(body).toEqual(errorDto.validationError([{ path: [key], message }]));
      });
    }
  });
});
