import request from 'supertest';
import { UserController } from 'src/controllers/user.controller.js';
import { Permission } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { UserService } from 'src/services/user.service.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { errorDto } from 'test/medium/responses.js';
import { ControllerContext, automock, controllerSetup, mockBaseService } from 'test/utils.js';

describe(UserController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(UserService);

  beforeAll(async () => {
    ctx = await controllerSetup(UserController, [
      { provide: LoggingRepository, useValue: automock(LoggingRepository, { strict: false }) },
      { provide: UserService, useValue: service },
    ]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('/users/me/admin-onboarding', () => {
    it('should require admin read access and return pending steps', async () => {
      ctx.authenticate.mockResolvedValue(authStub.admin);
      service.getAdminOnboardingProgress.mockResolvedValue({ pendingSteps: ['backup'] });

      const { status, body } = await request(ctx.getHttpServer()).get('/users/me/admin-onboarding');

      expect(status).toBe(200);
      expect(body).toEqual({ pendingSteps: ['backup'] });
      expect(ctx.authenticate).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ adminRoute: true, permission: Permission.UserOnboardingRead }),
        }),
      );
      expect(service.getAdminOnboardingProgress).toHaveBeenCalledWith(authStub.admin);
    });

    it('should require admin write access and acknowledge the supplied step', async () => {
      ctx.authenticate.mockResolvedValue(authStub.admin);

      const { status } = await request(ctx.getHttpServer())
        .patch('/users/me/admin-onboarding')
        .send({ stepId: 'backup' });

      expect(status).toBe(204);
      expect(ctx.authenticate).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ adminRoute: true, permission: Permission.UserOnboardingUpdate }),
        }),
      );
      expect(service.updateAdminOnboardingProgress).toHaveBeenCalledWith(authStub.admin, { stepId: 'backup' });
    });

    it('should reject an empty step ID', async () => {
      const { status } = await request(ctx.getHttpServer()).patch('/users/me/admin-onboarding').send({ stepId: '' });

      expect(status).toBe(400);
      expect(service.updateAdminOnboardingProgress).not.toHaveBeenCalled();
    });
  });

  describe('PUT /users/me', () => {
    it('should not allow null email', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .put(`/users/me`)
        .set('Authorization', `Bearer token`)
        .send({ email: null });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['email'], message: 'Invalid input: expected email, received object' }]),
      );
    });

    it.each([null, ''])('should store %j as an empty name', async (name) => {
      const { status } = await request(ctx.getHttpServer()).put(`/users/me`).send({ name });
      expect(status).toBe(200);
      expect(service.updateMe).toHaveBeenCalledWith(undefined, { name: '' });
    });

    it('should allow an empty avatarColor', async () => {
      await request(ctx.getHttpServer())
        .put(`/users/me`)
        .set('Authorization', `Bearer token`)
        .send({ avatarColor: null });
      expect(service.updateMe).toHaveBeenCalledWith(undefined, expect.objectContaining({ avatarColor: null }));
    });
  });

  describe('PUT /users/me/preferences', () => {
    it('should require an integer for download archive size', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .put(`/users/me/preferences`)
        .set('Authorization', `Bearer token`)
        .send({ download: { archiveSize: 1_234_567.89 } });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['download', 'archiveSize'], message: 'Invalid input: expected int, received number' },
        ]),
      );
    });

    it('should require a boolean for download include embedded videos', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .put(`/users/me/preferences`)
        .set('Authorization', `Bearer token`)
        .send({ download: { includeEmbeddedVideos: 1_234_567.89 } });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['download', 'includeEmbeddedVideos'], message: 'Invalid input: expected boolean, received number' },
        ]),
      );
    });

    it.each(['all', 'ALL', 'family, kids', 'family kids', 'family!'])(
      'should reject the apprise tag "%s"',
      async (tag) => {
        const { status } = await request(ctx.getHttpServer())
          .put(`/users/me/preferences`)
          .set('Authorization', `Bearer token`)
          .send({ appriseNotifications: { tag } });
        expect(status).toBe(400);
      },
    );

    it.each(['', 'family', 'kids_2', 'all-users'])('should accept the apprise tag "%s"', async (tag) => {
      const { status } = await request(ctx.getHttpServer())
        .put(`/users/me/preferences`)
        .set('Authorization', `Bearer token`)
        .send({ appriseNotifications: { tag } });
      expect(status).toBe(200);
    });
  });
});
