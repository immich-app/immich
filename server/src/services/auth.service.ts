import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { parseCookie } from 'cookie';
import { DateTime } from 'luxon';
import { IncomingHttpHeaders } from 'node:http';
import {
  AUTH_CODE_TTL,
  LOGIN_DUMMY_HASH,
  LOGIN_URL,
  MOBILE_REDIRECT,
  OAUTH_LINK_TTL,
  SALT_ROUNDS,
} from 'src/constants.js';
import { AuthSharedLink, AuthUser, UserAdmin } from 'src/database.js';
import {
  AuthCodeCreateDto,
  AuthCodeExchangeDto,
  AuthCodeResponseDto,
  AuthDto,
  AuthStatusResponseDto,
  ChangePasswordDto,
  LoginCredentialDto,
  LoginResponseDto,
  LogoutResponseDto,
  OAuthBackchannelLogoutDto,
  OAuthCallbackDto,
  OAuthConfigDto,
  OAuthProfile,
  OAuthProfileSchema,
  PinCodeChangeDto,
  PinCodeResetDto,
  PinCodeSetupDto,
  SessionUnlockDto,
  SignUpDto,
} from 'src/dtos/auth.dto.js';
import { SystemConfig, defaults } from 'src/dtos/config.dto.js';
import { UserAdminResponseDto, mapUserAdmin } from 'src/dtos/user.dto.js';
import { AuthChallengeType, AuthType, ImmichCookie, ImmichHeader, ImmichQuery, JobName, Permission } from 'src/enum.js';
import { OAuthConfig, OAuthRawProfile } from 'src/repositories/oauth.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import { isGranted } from 'src/utils/access.js';
import { generateProfileImage } from 'src/utils/profile-image.js';
import { getUserAgentDetails, isCrossOriginRequest } from 'src/utils/request.js';
import { getOAuthLinkCookieName } from 'src/utils/response.js';

export interface LoginDetails {
  isSecure: boolean;
  clientIp: string;
  deviceType: string;
  deviceOS: string;
  appVersion: string | null;
}

type OAuthClaimsConfig = Pick<
  SystemConfig['oauth'],
  'defaultStorageQuota' | 'storageLabelClaim' | 'storageQuotaClaim' | 'roleClaim'
>;

export class OAuthLinkRequiredException extends ForbiddenException {
  constructor(
    public readonly userEmail: string,
    public readonly oauthLinkToken: string,
  ) {
    super({ message: 'oauth_account_link_required', userEmail });
  }
}

export type ValidateRequest = {
  headers: IncomingHttpHeaders;
  queryParams: Record<string, string>;
  metadata: {
    sharedLinkRoute: boolean;
    adminRoute: boolean;
    /** `false` explicitly means no permission is required, which otherwise defaults to `all` */
    permission?: Permission | false;
    uri: string;
    method?: string;
  };
};

@Injectable()
export class AuthService extends BaseService {
  async login(dto: LoginCredentialDto, details: LoginDetails, headers: IncomingHttpHeaders) {
    const config = await this.getConfig({ withCache: false });
    if (!config.passwordLogin.enabled) {
      throw new UnauthorizedException('Password login has been disabled');
    }

    const user = await this.userRepository.getByEmail(dto.email, { withPassword: true });
    // Always run bcrypt so response time is constant regardless of whether the email
    // is registered, preventing timing-based user enumeration.
    const isAuthenticated = this.cryptoRepository.compareBcrypt(dto.password, user?.password ?? LOGIN_DUMMY_HASH);

    if (!user || !user.password || !isAuthenticated) {
      this.logger.warn(`Failed login attempt for user ${dto.email} from ip address ${details.clientIp}`);
      throw new UnauthorizedException('Incorrect email or password');
    }

    const link = config.oauth.enabled ? await this.consumeOAuthLink(headers, details.isSecure) : undefined;
    if (link) {
      const duplicate = await this.userRepository.getByOAuthId(link.sub);
      if (duplicate && duplicate.id !== user.id) {
        throw new BadRequestException('This OAuth account has already been linked to another user.');
      }

      this.logger.log(`Linking OAuth account ${link.sub} to user ${user.id}`);
      const linked = await this.userRepository.update(user.id, { oauthId: link.sub });
      this.resourceRepository.send({ userIds: [user.id], changed: [Resource.myUser()] });
      const profile = this.parseOAuthClaims(link.profile, config.oauth);
      const synced = await this.syncOAuthUser(linked, profile, config.oauth);
      return this.createLoginResponse(synced, details, link.sid, link.idToken);
    }

    return this.createLoginResponse(user, details);
  }

  async register(details: LoginDetails, headers: IncomingHttpHeaders) {
    const { oauth } = await this.getConfig({ withCache: false });
    if (!oauth.enabled || !oauth.autoRegister) {
      throw new BadRequestException('OAuth auto-register is disabled');
    }

    if (!this.getCookieOAuthLinkToken(headers, details.isSecure)) {
      throw new BadRequestException('Missing OAuth link token');
    }

    const link = await this.consumeOAuthLink(headers, details.isSecure);
    if (!link) {
      throw new BadRequestException('Invalid OAuth link token for registration');
    }
    const profile = this.parseOAuthClaims(link.profile, oauth);

    const existing = await this.userRepository.getByOAuthId(link.sub);
    if (existing) {
      throw new BadRequestException('This OAuth account has already been linked to another user.');
    }

    this.logger.log(`Registering new user from OAuth: ${link.sub}/${link.email}`);
    const user = await this.createUser({
      name:
        profile.name ||
        `${profile.given_name || ''} ${profile.family_name || ''}`.trim() ||
        profile.preferred_username ||
        link.email,
      email: link.email,
      oauthId: link.sub,
      quotaSizeInBytes:
        profile.immich_quota_bytes === undefined ? profile.defaults.immich_quota_bytes : profile.immich_quota_bytes,
      storageLabel: profile.immich_storage_label ?? null,
      isAdmin: profile.immich_role === 'admin',
    });

    if (!user.profileImagePath && profile.picture) {
      await this.syncProfilePicture(user, profile.picture);
    }

    return this.createLoginResponse(user, details, link.sid, link.idToken);
  }

  async createCode(auth: AuthDto, dto: AuthCodeCreateDto): Promise<AuthCodeResponseDto> {
    if (!auth.session) {
      throw new BadRequestException('This endpoint can only be used with a session token');
    }

    const code = this.cryptoRepository.randomBytesAsText(32);
    await this.authChallengeRepository.create({
      type: AuthChallengeType.AppLogin,
      challenge: this.hashCode(code),
      userId: auth.user.id,
      codeChallenge: dto.codeChallenge,
      expiresAt: DateTime.now().plus(AUTH_CODE_TTL).toJSDate(),
    });

    return { code };
  }

  async exchangeCode(dto: AuthCodeExchangeDto, loginDetails: LoginDetails): Promise<LoginResponseDto> {
    const record = await this.authChallengeRepository.consume({
      type: AuthChallengeType.AppLogin,
      challenge: this.hashCode(dto.code),
      codeChallenge: this.hashCode(dto.codeVerifier),
    });
    const user = record?.userId ? await this.userRepository.get(record.userId, {}) : undefined;
    if (!user) {
      throw new UnauthorizedException('Invalid code');
    }

    return this.createLoginResponse(user, loginDetails);
  }

  private hashCode(value: string) {
    return this.cryptoRepository.hashSha256(value).toString('base64url');
  }

  async logout(auth: AuthDto, authType: AuthType): Promise<LogoutResponseDto> {
    let oauthBearerToken: string | undefined;
    if (auth.session) {
      const session = await this.sessionRepository.get(auth.session.id);
      oauthBearerToken = session?.oauthBearerToken ?? undefined;
      await this.sessionRepository.delete(auth.session.id);
      await this.eventRepository.emit('SessionDelete', { sessionId: auth.session.id });
    }

    return {
      successful: true,
      redirectUri: await this.getLogoutEndpoint(authType, oauthBearerToken),
    };
  }

  async backchannelLogout(dto: OAuthBackchannelLogoutDto): Promise<void> {
    const { oauth } = await this.getConfig({ withCache: false });
    if (!oauth.enabled) {
      throw new BadRequestException('Received backchannel logout request but OAuth is not enabled');
    }

    let claims;
    try {
      claims = await this.oauthRepository.validateLogoutToken(oauth, dto.logout_token);
    } catch (error: Error | any) {
      this.logger.error(`Error backchannel logout: ${error.message}`);
      this.logger.error(error);

      throw new BadRequestException('Error backchannel logout: token validation failed');
    }

    if (!claims) {
      throw new BadRequestException('Invalid logout token: no claims found');
    }

    if (!claims.sub && !claims.sid) {
      throw new BadRequestException('Invalid logout token: it must contain either a sub or a sid claim');
    }

    const deletedSessionIds = await this.sessionRepository.invalidateOAuth({
      oauthSid: claims.sid,
      oauthId: claims.sub,
    });

    for (const sessionId of deletedSessionIds) {
      await this.eventRepository.emit('SessionDelete', { sessionId });
    }
  }

  async changePassword(auth: AuthDto, dto: ChangePasswordDto): Promise<UserAdminResponseDto> {
    const { password, newPassword } = dto;
    const user = await this.userRepository.getForChangePassword(auth.user.id);
    const isValid = this.validateSecret(password, user.password);
    if (!isValid) {
      throw new BadRequestException('Wrong password');
    }

    const hashedPassword = await this.cryptoRepository.hashBcrypt(newPassword, SALT_ROUNDS);

    const updatedUser = await this.userRepository.update(user.id, {
      password: hashedPassword,
      shouldChangePassword: false,
    });

    await this.eventRepository.emit('AuthChangePassword', {
      userId: user.id,
      currentSessionId: auth.session?.id,
      invalidateSessions: dto.invalidateSessions,
    });
    this.resourceRepository.send({ userIds: [user.id], changed: [Resource.myUser(), Resource.sessions()] });

    return mapUserAdmin(updatedUser);
  }

  async setupPinCode(auth: AuthDto, { pinCode }: PinCodeSetupDto) {
    const user = await this.userRepository.getForPinCode(auth.user.id);
    if (!user) {
      throw new UnauthorizedException();
    }

    if (user.pinCode) {
      throw new BadRequestException('User already has a PIN code');
    }

    const hashed = await this.cryptoRepository.hashBcrypt(pinCode, SALT_ROUNDS);
    await this.userRepository.update(auth.user.id, { pinCode: hashed });
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.authStatus()] });
  }

  async resetPinCode(auth: AuthDto, dto: PinCodeResetDto) {
    const user = await this.userRepository.getForPinCode(auth.user.id);
    this.validatePinCode(user, dto);

    await this.userRepository.update(auth.user.id, { pinCode: null });
    await this.sessionRepository.lockAll(auth.user.id);
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.authStatus()] });
  }

  async changePinCode(auth: AuthDto, dto: PinCodeChangeDto) {
    const user = await this.userRepository.getForPinCode(auth.user.id);
    this.validatePinCode(user, dto);

    const hashed = await this.cryptoRepository.hashBcrypt(dto.newPinCode, SALT_ROUNDS);
    await this.userRepository.update(auth.user.id, { pinCode: hashed });
  }

  private validatePinCode(
    user: { pinCode: string | null; password: string | null },
    dto: { pinCode?: string; password?: string },
  ) {
    if (!user.pinCode) {
      throw new BadRequestException('User does not have a PIN code');
    }

    if (dto.password) {
      if (!this.validateSecret(dto.password, user.password)) {
        throw new BadRequestException('Wrong password');
      }
    } else if (dto.pinCode) {
      if (!this.validateSecret(dto.pinCode, user.pinCode)) {
        throw new BadRequestException('Wrong PIN code');
      }
    } else {
      throw new BadRequestException('Either password or pinCode is required');
    }
  }

  async adminSignUp(dto: SignUpDto): Promise<UserAdminResponseDto> {
    const admin = await this.createUser({
      isAdmin: true,
      email: dto.email,
      name: dto.name,
      password: dto.password,
      storageLabel: 'admin',
    });

    return mapUserAdmin(admin);
  }

  async authenticate({ headers, queryParams, metadata }: ValidateRequest): Promise<AuthDto> {
    const { adminRoute, sharedLinkRoute, uri, method } = metadata;
    const authDto = await this.validate({ headers, queryParams, method });
    const requestedPermission = metadata.permission ?? Permission.All;

    if (!authDto.user.isAdmin && adminRoute) {
      this.logger.warn(`Denied access to admin only route: ${uri}`);
      throw new ForbiddenException('Forbidden');
    }

    if (authDto.sharedLink && !sharedLinkRoute) {
      this.logger.warn(`Denied access to non-shared route: ${uri}`);
      throw new ForbiddenException('Forbidden');
    }

    if (
      authDto.apiKey &&
      requestedPermission !== false &&
      !isGranted({ requested: [requestedPermission], current: authDto.apiKey.permissions })
    ) {
      throw new ForbiddenException(`Missing required permission: ${requestedPermission}`);
    }

    return authDto;
  }

  private async validate({
    headers,
    queryParams,
    method,
  }: Omit<ValidateRequest, 'metadata'> & { method?: string }): Promise<AuthDto> {
    const shareKey = (headers[ImmichHeader.SharedLinkKey] || queryParams[ImmichQuery.SharedLinkKey]) as string;
    const shareSlug = (headers[ImmichHeader.SharedLinkSlug] || queryParams[ImmichQuery.SharedLinkSlug]) as string;
    const explicitSession = (headers[ImmichHeader.UserToken] ||
      headers[ImmichHeader.SessionToken] ||
      queryParams[ImmichQuery.SessionKey] ||
      this.getBearerToken(headers)) as string;
    const session = explicitSession || this.getCookieToken(headers);
    const apiKey = (headers[ImmichHeader.ApiKey] || queryParams[ImmichQuery.ApiKey]) as string;

    if (shareKey) {
      return this.validateSharedLinkKey(shareKey);
    }

    if (shareSlug) {
      return this.validateSharedLinkSlug(shareSlug);
    }

    if (session) {
      if (!explicitSession && isCrossOriginRequest(headers, method)) {
        this.logger.warn(
          `Blocked cross-origin request: origin=${headers.origin}, host=${headers.host}, sec-fetch-site=${headers['sec-fetch-site']}`,
        );
        throw new ForbiddenException('Cross-origin request blocked');
      }

      return this.validateSession(session, headers, !!explicitSession);
    }

    if (apiKey) {
      return this.validateApiKey(apiKey);
    }

    throw new UnauthorizedException('Authentication required');
  }

  getMobileRedirect(url: string) {
    return `${MOBILE_REDIRECT}?${url.split('?', 2)[1] || ''}`;
  }

  async validateOAuthReLinkToken(plainToken: string, headers: IncomingHttpHeaders) {
    this.requireSameOrigin(headers);

    const { oauth } = await this.getConfig({ withCache: false });
    if (!oauth.enabled) {
      throw new BadRequestException('OAuth is not enabled');
    }

    const record = await this.authChallengeRepository.exists({
      type: AuthChallengeType.OAuthReLink,
      challenge: this.hashCode(plainToken),
    });
    if (!record) {
      throw new BadRequestException('Invalid or expired re-link token');
    }
  }

  async authorize(dto: OAuthConfigDto) {
    const { oauth } = await this.getConfig({ withCache: false });

    if (!oauth.enabled) {
      throw new BadRequestException('OAuth is not enabled');
    }

    return await this.oauthRepository.authorize(
      oauth,
      this.resolveRedirectUri(oauth, dto.redirectUri),
      dto.state,
      dto.codeChallenge,
    );
  }

  private parseOAuthClaims(profile: OAuthRawProfile, oauth: OAuthConfig) {
    const { defaultStorageQuota, storageLabelClaim, storageQuotaClaim, roleClaim } = oauth;

    return OAuthProfileSchema.parse({
      ...profile,
      defaults: { immich_quota_bytes: defaultStorageQuota },
      immich_storage_label: profile[storageLabelClaim],
      immich_quota_bytes: profile[storageQuotaClaim],
      immich_role: profile[roleClaim],
    });
  }

  async callback(dto: OAuthCallbackDto, headers: IncomingHttpHeaders, loginDetails: LoginDetails) {
    this.requireSameOrigin(headers);

    const { oauth } = await this.getConfig({ withCache: false });
    if (!oauth.enabled) {
      throw new BadRequestException('OAuth is not enabled');
    }

    const expectedState = dto.state ?? this.getCookieOauthState(headers);
    if (!expectedState?.length) {
      throw new BadRequestException('OAuth state is missing');
    }

    const codeVerifier = dto.codeVerifier ?? this.getCookieCodeVerifier(headers);
    if (!codeVerifier?.length) {
      throw new BadRequestException('OAuth code verifier is missing');
    }

    const url = this.resolveRedirectUri(oauth, dto.url);
    const {
      rawProfile,
      sid: oauthSid,
      idToken: oauthBearerToken,
    } = await this.oauthRepository.getProfileAndOAuthSid(oauth, url, expectedState, codeVerifier);
    const profile = this.parseOAuthClaims(rawProfile, oauth);
    this.logger.debug(`Logging in with OAuth: ${JSON.stringify(profile)}`);
    let user: UserAdmin | undefined = await this.userRepository.getByOAuthId(profile.sub);
    const sessionUserId = await this.getSessionUserId(headers);

    const reLinkTokenCookie = this.getCookieOAuthLinkToken(headers, loginDetails.isSecure);
    if (reLinkTokenCookie) {
      const record = await this.authChallengeRepository.consume({
        type: AuthChallengeType.OAuthReLink,
        challenge: this.hashCode(reLinkTokenCookie),
      });
      if (record) {
        if (sessionUserId && record.userId !== sessionUserId) {
          throw new BadRequestException('This re-link token belongs to another user.');
        }

        user = await this.completeAdminIssuedReLink(record.userId, profile.sub);
      }
    }

    if (user && sessionUserId && user.id !== sessionUserId) {
      throw new BadRequestException('This OAuth account has already been linked to another user.');
    }

    if (user) {
      user = await this.syncOAuthUser(user, profile, oauth);
      return this.createLoginResponse(user, loginDetails, oauthSid, oauthBearerToken);
    }

    if (!profile.email) {
      throw new BadRequestException('OAuth profile does not have an email address');
    }

    const plainToken = this.cryptoRepository.randomBytesAsText(32);
    await this.authChallengeRepository.create({
      type: AuthChallengeType.OAuthLink,
      challenge: this.hashCode(plainToken),
      data: { sub: profile.sub, email: profile.email, sid: oauthSid, idToken: oauthBearerToken, profile: rawProfile },
      expiresAt: DateTime.now().plus(OAUTH_LINK_TTL).toJSDate(),
    });
    throw new OAuthLinkRequiredException(profile.email, plainToken);
  }

  private requireSameOrigin(headers: IncomingHttpHeaders) {
    if (isCrossOriginRequest(headers)) {
      throw new ForbiddenException('Cross-origin request blocked');
    }
  }

  private async getSessionUserId(headers: IncomingHttpHeaders) {
    const token = this.getCookieToken(headers);
    if (!token) {
      return;
    }

    const session = await this.sessionRepository.getByToken(this.cryptoRepository.hashSha256(token));
    return session?.user?.id;
  }

  private async consumeOAuthLink(headers: IncomingHttpHeaders, isSecure: boolean) {
    const token = this.getCookieOAuthLinkToken(headers, isSecure);
    if (!token) {
      return;
    }

    const record = await this.authChallengeRepository.consume({
      type: AuthChallengeType.OAuthLink,
      challenge: this.hashCode(token),
    });
    return record?.data ?? undefined;
  }

  private async completeAdminIssuedReLink(userId: string | null, oauthId: string) {
    const targetUser = userId ? await this.userRepository.get(userId, {}) : undefined;
    if (!targetUser) {
      throw new BadRequestException('The user for this re-link token no longer exists');
    }

    const duplicate = await this.userRepository.getByOAuthId(oauthId);
    if (duplicate && duplicate.id !== targetUser.id) {
      throw new BadRequestException('This OAuth account has already been linked to another user.');
    }

    this.logger.log(`Completing admin-issued OAuth re-link for user ${targetUser.id}`);
    const user = await this.userRepository.update(targetUser.id, { oauthId });
    this.resourceRepository.send({ userIds: [targetUser.id], changed: [Resource.myUser()] });
    return user;
  }

  private async syncOAuthUser(user: UserAdmin, profile: OAuthProfile, oauth: OAuthClaimsConfig) {
    const isAdmin = profile.immich_role === 'admin';
    if (profile.immich_role && isAdmin !== user.isAdmin) {
      user = await this.userRepository.update(user.id, { isAdmin });
    }

    user = await this.syncOAuthClaims(user, profile, oauth);

    if (!user.profileImagePath && profile.picture) {
      await this.syncProfilePicture(user, profile.picture);
    }

    return user;
  }

  private async syncProfilePicture(user: UserAdmin, url: string) {
    try {
      const oldPath = user.profileImagePath;
      const data = await this.oauthRepository.getProfilePicture(url);

      const config = await this.getConfig({ withCache: true });
      const profileImagePath = await generateProfileImage(
        { media: this.mediaRepository, crypto: this.cryptoRepository, storageCore: this.storageCore },
        config,
        user.id,
        Buffer.from(data),
      );

      await this.userRepository.update(user.id, { profileImagePath, profileChangedAt: new Date() });

      if (oldPath) {
        await this.jobRepository.queue({ name: JobName.FileDelete, data: { files: [oldPath] } });
      }
    } catch (error: Error | any) {
      this.logger.warn(`Unable to sync oauth profile picture: ${error}\n${error?.stack}`);
    }
  }

  async unlink(auth: AuthDto): Promise<UserAdminResponseDto> {
    if (auth.session) {
      await this.sessionRepository.update(auth.session.id, { oauthSid: null, oauthBearerToken: null });
    }

    const user = await this.userRepository.update(auth.user.id, { oauthId: null });
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.myUser()] });
    return mapUserAdmin(user);
  }

  private async getLogoutEndpoint(authType: AuthType, oauthBearerToken?: string | null): Promise<string> {
    if (authType !== AuthType.OAuth) {
      return LOGIN_URL;
    }

    const config = await this.getConfig({ withCache: false });
    if (!config.oauth.enabled) {
      return LOGIN_URL;
    }

    const endSessionEndpoint =
      config.oauth.endSessionEndpoint || (await this.oauthRepository.getLogoutEndpoint(config.oauth));

    if (!endSessionEndpoint) {
      return LOGIN_URL;
    }

    const url = new URL(endSessionEndpoint);

    if (oauthBearerToken) {
      url.searchParams.set('id_token_hint', oauthBearerToken);
    }

    return url.href;
  }

  private getBearerToken(headers: IncomingHttpHeaders): string | null {
    const [type, token] = (headers.authorization || '').split(' ', 2);
    if (type.toLowerCase() === 'bearer') {
      return token;
    }

    return null;
  }

  private getCookieToken(headers: IncomingHttpHeaders): string | null {
    const cookies = parseCookie(headers.cookie || '');
    return cookies[ImmichCookie.AccessToken] || null;
  }

  private getCookieOauthState(headers: IncomingHttpHeaders): string | null {
    const cookies = parseCookie(headers.cookie || '');
    return cookies[ImmichCookie.OAuthState] || null;
  }

  private getCookieCodeVerifier(headers: IncomingHttpHeaders): string | null {
    const cookies = parseCookie(headers.cookie || '');
    return cookies[ImmichCookie.OAuthCodeVerifier] || null;
  }

  private getCookieOAuthLinkToken(headers: IncomingHttpHeaders, isSecure: boolean): string | null {
    const cookies = parseCookie(headers.cookie || '');
    return cookies[getOAuthLinkCookieName(isSecure)] || null;
  }

  async validateSharedLinkKey(key: string | string[]): Promise<AuthDto> {
    key = Array.isArray(key) ? key[0] : key;

    const bytes = Buffer.from(key, key.length === 100 ? 'hex' : 'base64url');
    const sharedLink = await this.sharedLinkRepository.getByKey(bytes);
    if (!this.isValidSharedLink(sharedLink)) {
      throw new UnauthorizedException('Invalid share key');
    }

    return { user: sharedLink.user, sharedLink };
  }

  async validateSharedLinkSlug(slug: string | string[]): Promise<AuthDto> {
    slug = Array.isArray(slug) ? slug[0] : slug;

    const sharedLink = await this.sharedLinkRepository.getBySlug(slug);
    if (!this.isValidSharedLink(sharedLink)) {
      throw new UnauthorizedException('Invalid share slug');
    }

    return { user: sharedLink.user, sharedLink };
  }

  private isValidSharedLink(
    sharedLink?: AuthSharedLink & { user: AuthUser | null },
  ): sharedLink is AuthSharedLink & { user: AuthUser } {
    return !!sharedLink?.user && (!sharedLink.expiresAt || new Date(sharedLink.expiresAt) > new Date());
  }

  private async validateApiKey(key: string): Promise<AuthDto> {
    const hashed = this.cryptoRepository.hashSha256(key);
    const apiKey = await this.apiKeyRepository.getKey(hashed);
    if (apiKey?.user) {
      return {
        user: apiKey.user,
        apiKey,
      };
    }

    throw new UnauthorizedException('Invalid API key');
  }

  private validateSecret(inputSecret: string, existingHash?: string | null): boolean {
    if (!existingHash) {
      return false;
    }

    return this.cryptoRepository.compareBcrypt(inputSecret, existingHash);
  }

  private async validateSession(token: string, headers: IncomingHttpHeaders, explicit: boolean): Promise<AuthDto> {
    const hashed = this.cryptoRepository.hashSha256(token);
    const session = await this.sessionRepository.getByToken(hashed);
    if (session?.user) {
      const { appVersion, deviceOS, deviceType } = getUserAgentDetails(headers);
      const now = DateTime.now();
      const updatedAt = DateTime.fromJSDate(session.updatedAt);
      const diff = now.diff(updatedAt, ['hours']);
      if (diff.hours > 1 || appVersion !== session.appVersion) {
        await this.sessionRepository.update(session.id, {
          id: session.id,
          updatedAt: new Date(),
          appVersion,
          deviceOS,
          deviceType,
        });
      }

      // Pin check
      let hasElevatedPermission = false;

      if (session.pinExpiresAt) {
        const pinExpiresAt = DateTime.fromJSDate(session.pinExpiresAt);
        hasElevatedPermission = pinExpiresAt > now;

        if (hasElevatedPermission && now.plus({ minutes: 5 }) > pinExpiresAt) {
          await this.sessionRepository.update(session.id, {
            pinExpiresAt: DateTime.now().plus({ minutes: 5 }).toJSDate(),
          });
        }
      }

      return {
        user: session.user,
        session: {
          id: session.id,
          hasElevatedPermission,
          explicit,
        },
      };
    }

    throw new UnauthorizedException('Invalid user token');
  }

  async unlockSession(auth: AuthDto, dto: SessionUnlockDto): Promise<void> {
    if (!auth.session) {
      throw new BadRequestException('This endpoint can only be used with a session token');
    }

    const user = await this.userRepository.getForPinCode(auth.user.id);
    this.validatePinCode(user, { pinCode: dto.pinCode });

    await this.sessionRepository.update(auth.session.id, {
      pinExpiresAt: DateTime.now().plus({ minutes: 15 }).toJSDate(),
    });
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.authStatus()] });
  }

  async lockSession(auth: AuthDto): Promise<void> {
    if (!auth.session) {
      throw new BadRequestException('This endpoint can only be used with a session token');
    }

    await this.sessionRepository.update(auth.session.id, { pinExpiresAt: null });
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.authStatus()] });
  }

  private async syncOAuthClaims(user: UserAdmin, profile: OAuthProfile, oauth: OAuthClaimsConfig): Promise<UserAdmin> {
    const updates: {
      storageLabel?: string | null;
      quotaSizeInBytes?: number | null;
    } = {};

    if (
      oauth.storageLabelClaim !== defaults.oauth.storageLabelClaim &&
      profile.immich_storage_label !== undefined &&
      profile.immich_storage_label !== user.storageLabel
    ) {
      const duplicate = profile.immich_storage_label
        ? await this.userRepository.getByStorageLabel(profile.immich_storage_label)
        : undefined;

      if (duplicate && duplicate.id !== user.id) {
        this.logger.warn(`Unable to sync OAuth storage label for user ${user.id}: label already in use`);
      } else {
        updates.storageLabel = profile.immich_storage_label;
      }
    }

    if (profile.immich_quota_bytes !== undefined && profile.immich_quota_bytes !== user.quotaSizeInBytes) {
      updates.quotaSizeInBytes = profile.immich_quota_bytes;
    }

    if (Object.keys(updates).length === 0) {
      return user;
    }

    if (updates.quotaSizeInBytes) {
      await this.userRepository.syncUsage(user.id);
    }

    return this.userRepository.update(user.id, { ...updates, updatedAt: new Date() });
  }

  private resolveRedirectUri(
    { mobileRedirectUri, mobileOverrideEnabled }: { mobileRedirectUri: string; mobileOverrideEnabled: boolean },
    url: string,
  ) {
    if (mobileOverrideEnabled && mobileRedirectUri) {
      return url.replace(/app\.immich:\/+oauth-callback/, () => mobileRedirectUri);
    }
    return url;
  }

  async getAuthStatus(auth: AuthDto): Promise<AuthStatusResponseDto> {
    const user = await this.userRepository.getForPinCode(auth.user.id);
    if (!user) {
      throw new UnauthorizedException();
    }

    const session = auth.session ? await this.sessionRepository.get(auth.session.id) : undefined;

    return {
      pinCode: !!user.pinCode,
      password: !!user.password,
      isElevated: !!auth.session?.hasElevatedPermission,
      expiresAt: session?.expiresAt?.toISOString(),
      pinExpiresAt: session?.pinExpiresAt?.toISOString(),
    };
  }
}
