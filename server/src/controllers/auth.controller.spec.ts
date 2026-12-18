import { BadRequestException } from '@nestjs/common';
import request from 'supertest';
import { AuthController } from 'src/controllers/auth.controller.js';
import { LoginResponseDto } from 'src/dtos/auth.dto.js';
import { AuthService } from 'src/services/auth.service.js';
import { mediumFactory } from 'test/medium.factory.js';
import { errorDto } from 'test/medium/responses.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(AuthController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(AuthService);

  beforeAll(async () => {
    ctx = await controllerSetup(AuthController, [{ provide: AuthService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('POST /auth/admin-sign-up', () => {
    const name = 'admin';
    const email = 'admin@immich.cloud';
    const password = 'password';

    it('should require an email address', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/auth/admin-sign-up').send({ name, password });
      expect(status).toEqual(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['email'], message: 'Invalid input: expected email, received undefined' }]),
      );
    });

    it('should require a password', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/auth/admin-sign-up').send({ name, email });
      expect(status).toEqual(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['password'], message: 'Invalid input: expected string, received undefined' },
        ]),
      );
    });

    it('should require a name', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/auth/admin-sign-up').send({ email, password });
      expect(status).toEqual(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['name'], message: 'Invalid input: expected string, received undefined' }]),
      );
    });

    it.each([null, ''])('should store %j as an empty name', async (name) => {
      const { status } = await request(ctx.getHttpServer()).post('/auth/admin-sign-up').send({ name, email, password });
      expect(status).toEqual(201);
      expect(service.adminSignUp).toHaveBeenCalledWith({ name: '', email, password });
    });

    it('should require a valid email', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/auth/admin-sign-up')
        .send({ name, email: 'immich', password });
      expect(status).toEqual(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['email'], message: 'Invalid input: expected email, received string' }]),
      );
    });

    it('should transform email to lower case', async () => {
      service.adminSignUp.mockReset();
      const { status } = await request(ctx.getHttpServer())
        .post('/auth/admin-sign-up')
        .send({ name: 'admin', password: 'password', email: 'aDmIn@IMMICH.cloud' });
      expect(status).toEqual(201);
      expect(service.adminSignUp).toHaveBeenCalledWith(expect.objectContaining({ email: 'admin@immich.cloud' }));
    });

    it('should accept an email with a local domain', async () => {
      const { status } = await request(ctx.getHttpServer())
        .post('/auth/admin-sign-up')
        .send({ name: 'admin', password: 'password', email: 'admin@local' });
      expect(status).toEqual(201);
    });

    it('should not sign up an admin when setup is unavailable', async () => {
      ctx.requireSetupAvailable.mockRejectedValue(new BadRequestException('Admin setup is not available'));

      const { status, body } = await request(ctx.getHttpServer())
        .post('/auth/admin-sign-up')
        .send({ name, email, password });

      expect(status).toEqual(400);
      expect(body).toEqual(errorDto.badRequest('Admin setup is not available'));
      expect(service.adminSignUp).not.toHaveBeenCalled();
    });
  });

  describe('POST /auth/login', () => {
    it(`should require an email and password`, async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/auth/login').send({ name: 'admin' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['email'], message: 'Invalid input: expected email, received undefined' },
          { path: ['password'], message: 'Invalid input: expected string, received undefined' },
        ]),
      );
    });

    it(`should not allow null email`, async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ name: 'admin', email: null, password: 'password' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['email'], message: 'Invalid input: expected email, received object' }]),
      );
    });

    it(`should not allow null password`, async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ name: 'admin', email: 'admin@immich.cloud', password: null });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['password'], message: 'Invalid input: expected string, received null' }]),
      );
    });

    it('should not allow an empty password', async () => {
      const { status } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ email: 'admin@immich.cloud', password: '' });
      expect(status).toBe(400);
      expect(service.login).not.toHaveBeenCalled();
    });

    it('should reject an invalid email', async () => {
      service.login.mockResolvedValue({ accessToken: 'access-token' } as LoginResponseDto);

      const { status, body } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ name: 'admin', email: [], password: 'password' });

      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['email'], message: 'Invalid input: expected email, received object' }]),
      );
    });

    it('should transform the email to all lowercase', async () => {
      service.login.mockResolvedValue({ accessToken: 'access-token' } as LoginResponseDto);

      const { status } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ name: 'admin', email: 'aDmIn@iMmIcH.ApP', password: 'password' });

      expect(status).toBe(201);
      expect(service.login).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'admin@immich.app' }),
        expect.anything(),
        expect.anything(),
      );
    });

    it('should accept an email with a local domain', async () => {
      service.login.mockResolvedValue({ accessToken: 'access-token' } as LoginResponseDto);

      const { status } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ name: 'admin', email: 'admin@local', password: 'password' });

      expect(status).toEqual(201);
      expect(service.login).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'admin@local' }),
        expect.anything(),
        expect.anything(),
      );
    });

    it('should clear the link token cookie on successful login when it was present', async () => {
      const loginResponse = mediumFactory.loginResponse();
      service.login.mockResolvedValue(loginResponse);

      const { status, headers } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .set('Cookie', 'immich_oauth_link_token=plain')
        .send({ name: 'admin', email: 'admin@local', password: 'password' });

      expect(status).toEqual(201);
      const cookies = (headers['set-cookie'] as unknown as string[]).join('\n');
      expect(cookies).toMatch(/immich_oauth_link_token=;/);
    });

    it('should keep the link token cookie when login fails', async () => {
      service.login.mockRejectedValue(new Error('Incorrect email or password'));

      const { headers } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .set('Cookie', 'immich_oauth_link_token=plain')
        .send({ name: 'admin', email: 'admin@local', password: 'wrong' });

      const cookies = (headers['set-cookie'] as unknown as string[] | undefined)?.join('\n') ?? '';
      expect(cookies).not.toMatch(/immich_oauth_link_token=/);
    });

    it('should not set a link token cookie header when no link token was present', async () => {
      const loginResponse = mediumFactory.loginResponse();
      service.login.mockResolvedValue(loginResponse);

      const { headers } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ name: 'admin', email: 'admin@local', password: 'password' });

      const cookies = (headers['set-cookie'] as unknown as string[]).join('\n');
      expect(cookies).not.toMatch(/immich_oauth_link_token=/);
    });

    it('should auth cookies on a secure connection', async () => {
      const loginResponse = mediumFactory.loginResponse();
      service.login.mockResolvedValue(loginResponse);
      const { status, body, headers } = await request(ctx.getHttpServer())
        .post('/auth/login')
        .send({ name: 'admin', email: 'admin@local', password: 'password' });

      expect(status).toEqual(201);
      expect(body).toEqual(loginResponse);

      const cookies = headers['set-cookie'];
      expect(cookies).toHaveLength(3);
      expect(cookies[0].split(';').map((item) => item.trim())).toEqual([
        `immich_access_token=${loginResponse.accessToken}`,
        'Max-Age=34560000',
        'Path=/',
        expect.stringContaining('Expires='),
        'HttpOnly',
        'SameSite=Lax',
      ]);
      expect(cookies[1].split(';').map((item) => item.trim())).toEqual([
        'immich_auth_type=password',
        'Max-Age=34560000',
        'Path=/',
        expect.stringContaining('Expires='),
        'HttpOnly',
        'SameSite=Lax',
      ]);
      expect(cookies[2].split(';').map((item) => item.trim())).toEqual([
        'immich_is_authenticated=true',
        'Max-Age=34560000',
        'Path=/',
        expect.stringContaining('Expires='),
        'SameSite=Lax',
      ]);
    });
  });

  describe('POST /auth/register', () => {
    it('should clear the link token cookie on successful register', async () => {
      const loginResponse = mediumFactory.loginResponse();
      service.register.mockResolvedValue(loginResponse);

      const { headers } = await request(ctx.getHttpServer())
        .post('/auth/register')
        .set('Cookie', 'immich_oauth_link_token=plain')
        .send({});

      const cookies = (headers['set-cookie'] as unknown as string[]).join('\n');
      expect(cookies).toMatch(/immich_oauth_link_token=;/);
    });

    it('should keep the link token cookie when register fails', async () => {
      service.register.mockRejectedValue(new Error('Missing OAuth link token'));

      const { headers } = await request(ctx.getHttpServer())
        .post('/auth/register')
        .set('Cookie', 'immich_oauth_link_token=plain')
        .send({});

      const cookies = (headers['set-cookie'] as unknown as string[] | undefined)?.join('\n') ?? '';
      expect(cookies).not.toMatch(/immich_oauth_link_token=/);
    });
  });

  describe('POST /auth/logout', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer()).post('/auth/logout');
      expect(ctx.authenticate).toHaveBeenCalled();
    });
  });

  describe('POST /auth/change-password', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer())
        .post('/auth/change-password')
        .send({ password: 'password', newPassword: 'Password1234', invalidateSessions: false });
      expect(ctx.authenticate).toHaveBeenCalled();
    });
  });

  describe('POST /auth/pin-code', () => {
    it('should reject 5 digits', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/auth/pin-code').send({ pinCode: '12345' });
      expect(status).toEqual(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['pinCode'], message: String.raw`Invalid string: must match pattern /^\d{6}$/` },
        ]),
      );
    });

    it('should reject 7 digits', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/auth/pin-code').send({ pinCode: '1234567' });
      expect(status).toEqual(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['pinCode'], message: String.raw`Invalid string: must match pattern /^\d{6}$/` },
        ]),
      );
    });

    it('should reject non-numbers', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/auth/pin-code').send({ pinCode: 'A12345' });
      expect(status).toEqual(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['pinCode'], message: String.raw`Invalid string: must match pattern /^\d{6}$/` },
        ]),
      );
    });
  });

  describe('POST /auth/code', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer())
        .post('/auth/code')
        .send({ codeChallenge: 'a'.repeat(43) });
      expect(ctx.authenticate).toHaveBeenCalled();
    });

    it.each([
      { name: 'missing', codeChallenge: undefined },
      { name: 'too short', codeChallenge: 'a'.repeat(42) },
      { name: 'too long', codeChallenge: 'a'.repeat(44) },
      { name: 'not base64url', codeChallenge: `${'a'.repeat(42)}=` },
    ])('should reject a $name code challenge', async ({ codeChallenge }) => {
      const { status } = await request(ctx.getHttpServer()).post('/auth/code').send({ codeChallenge });
      expect(status).toEqual(400);
      expect(service.createCode).not.toHaveBeenCalled();
    });

    it('should respond with 201', async () => {
      service.createCode.mockResolvedValue({ code: 'code' });
      const { status, body } = await request(ctx.getHttpServer())
        .post('/auth/code')
        .send({ codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM' });
      expect(status).toEqual(201);
      expect(body).toEqual({ code: 'code' });
    });
  });

  describe('POST /auth/exchange', () => {
    const codeVerifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

    it('should not be an authenticated route', async () => {
      service.exchangeCode.mockResolvedValue({ accessToken: 'token' } as LoginResponseDto);
      await request(ctx.getHttpServer()).post('/auth/exchange').send({ code: 'code', codeVerifier });
      expect(ctx.authenticate).not.toHaveBeenCalled();
    });

    it.each([
      { name: 'a missing code', dto: { codeVerifier } },
      { name: 'an empty code', dto: { code: '', codeVerifier } },
      { name: 'a too short code verifier', dto: { code: 'code', codeVerifier: 'a'.repeat(42) } },
      { name: 'a too long code verifier', dto: { code: 'code', codeVerifier: 'a'.repeat(129) } },
      { name: 'a non base64url code verifier', dto: { code: 'code', codeVerifier: `${'a'.repeat(42)}~` } },
    ])('should reject $name', async ({ dto }) => {
      const { status } = await request(ctx.getHttpServer()).post('/auth/exchange').send(dto);
      expect(status).toEqual(400);
      expect(service.exchangeCode).not.toHaveBeenCalled();
    });

    it('should respond with 201 and set the auth cookies', async () => {
      service.exchangeCode.mockResolvedValue({ accessToken: 'token' } as LoginResponseDto);
      const { status, headers } = await request(ctx.getHttpServer())
        .post('/auth/exchange')
        .send({ code: 'code', codeVerifier });
      expect(status).toEqual(201);
      expect(headers['set-cookie']).toEqual([
        expect.stringContaining('immich_access_token=token; Max-Age=34560000; Path=/; Expires='),
        expect.stringContaining('immich_auth_type=code; Max-Age=34560000; Path=/; Expires='),
        expect.stringContaining('immich_is_authenticated=true; Max-Age=34560000; Path=/; Expires='),
      ]);
      expect(service.exchangeCode).toHaveBeenCalledWith({ code: 'code', codeVerifier }, expect.anything());
    });
  });
});
