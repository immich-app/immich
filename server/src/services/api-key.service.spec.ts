import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Permission } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { ApiKeyService } from 'src/services/api-key.service.js';
import { ApiKeyFactory } from 'test/factories/api-key.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { SessionFactory } from 'test/factories/session.factory.js';
import { newUuid } from 'test/small.factory.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

describe(ApiKeyService.name, () => {
  let sut: ApiKeyService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(ApiKeyService));
  });

  describe('create', () => {
    it('should create a new key', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id, permissions: [Permission.All] });
      const key = 'super-secret';

      mocks.crypto.randomBytesAsText.mockReturnValue(key);
      mocks.apiKey.create.mockResolvedValue(apiKey);

      await sut.create(auth, { name: apiKey.name, permissions: apiKey.permissions });

      expect(mocks.apiKey.create).toHaveBeenCalledWith({
        key: Buffer.from('super-secret (hashed)'),
        name: apiKey.name,
        permissions: apiKey.permissions,
        userId: apiKey.userId,
      });
      expect(mocks.crypto.randomBytesAsText).toHaveBeenCalled();
      expect(mocks.crypto.hashSha256).toHaveBeenCalled();
    });

    it('should not require a name', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });
      const key = 'super-secret';

      mocks.crypto.randomBytesAsText.mockReturnValue(key);
      mocks.apiKey.create.mockResolvedValue(apiKey);

      await sut.create(auth, { permissions: [Permission.All] });

      expect(mocks.apiKey.create).toHaveBeenCalledWith({
        key: Buffer.from('super-secret (hashed)'),
        name: 'API Key',
        permissions: [Permission.All],
        userId: auth.user.id,
      });
      expect(mocks.crypto.randomBytesAsText).toHaveBeenCalled();
      expect(mocks.crypto.hashSha256).toHaveBeenCalled();
    });

    it('should throw an error if the api key does not have sufficient permissions', async () => {
      const auth = AuthFactory.from()
        .apiKey({ permissions: [Permission.AssetRead] })
        .build();

      await expect(sut.create(auth, { permissions: [Permission.AssetUpdate] })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should throw an error if the session does not have sufficient permissions', async () => {
      const auth = AuthFactory.from()
        .session({ permissions: [Permission.ApiKeyCreate] })
        .build();

      await expect(sut.create(auth, { permissions: [Permission.All] })).rejects.toThrow(
        'Cannot grant permissions you do not have',
      );
      expect(mocks.apiKey.create).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should tell the user about the new key', async () => {
      const auth = AuthFactory.create();
      mocks.apiKey.create.mockResolvedValue(ApiKeyFactory.create({ userId: auth.user.id }));

      await sut.create(auth, { permissions: [Permission.All] });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.apiKeys()] });
    });
  });

  describe('update', () => {
    it('should throw an error if the key is not found', async () => {
      const id = newUuid();
      const auth = AuthFactory.create();

      mocks.apiKey.getById.mockResolvedValue(void 0);

      await expect(sut.update(auth, id, { name: 'New Name', permissions: [Permission.All] })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.apiKey.update).not.toHaveBeenCalledWith(id);
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should update a key', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });
      const newName = 'New name';

      mocks.apiKey.getById.mockResolvedValue(apiKey);
      mocks.apiKey.update.mockResolvedValue(apiKey);

      await sut.update(auth, apiKey.id, { name: newName, permissions: [Permission.All] });

      expect(mocks.apiKey.update).toHaveBeenCalledWith(auth.user.id, apiKey.id, {
        name: newName,
        permissions: [Permission.All],
      });
    });

    it('should tell the owner about the changed key', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });
      mocks.apiKey.getById.mockResolvedValue(apiKey);
      mocks.apiKey.update.mockResolvedValue(apiKey);

      await sut.update(auth, apiKey.id, { name: 'New name' });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.apiKey(apiKey)] });
    });

    it('should update permissions', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });
      const newPermissions = [Permission.ActivityCreate, Permission.ActivityRead, Permission.ActivityUpdate];

      mocks.apiKey.getById.mockResolvedValue(apiKey);
      mocks.apiKey.update.mockResolvedValue(apiKey);

      await sut.update(auth, apiKey.id, { name: apiKey.name, permissions: newPermissions });

      expect(mocks.apiKey.update).toHaveBeenCalledWith(auth.user.id, apiKey.id, {
        name: apiKey.name,
        permissions: newPermissions,
      });
    });

    it('should not add permissions the session does not have', async () => {
      const auth = AuthFactory.from()
        .session({ permissions: [Permission.ApiKeyUpdate] })
        .build();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id, permissions: [Permission.ApiKeyUpdate] });
      mocks.apiKey.getById.mockResolvedValue(apiKey);

      await expect(sut.update(auth, apiKey.id, { permissions: [Permission.All] })).rejects.toThrow(
        'Cannot grant permissions you do not have',
      );

      expect(mocks.apiKey.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    describe('api key auth', () => {
      it('should prevent adding Permission.all', async () => {
        const permissions = [Permission.ApiKeyCreate, Permission.ApiKeyUpdate, Permission.AssetRead];
        const auth = AuthFactory.from().apiKey({ permissions }).build();
        const apiKey = ApiKeyFactory.create({ userId: auth.user.id, permissions });

        mocks.apiKey.getById.mockResolvedValue(apiKey);

        await expect(sut.update(auth, apiKey.id, { permissions: [Permission.All] })).rejects.toThrow(
          'Cannot grant permissions you do not have',
        );

        expect(mocks.apiKey.update).not.toHaveBeenCalled();
        expect(mocks.resource.send).not.toHaveBeenCalled();
      });

      it('should prevent adding a new permission', async () => {
        const permissions = [Permission.ApiKeyCreate, Permission.ApiKeyUpdate, Permission.AssetRead];
        const auth = AuthFactory.from().apiKey({ permissions }).build();
        const apiKey = ApiKeyFactory.create({ userId: auth.user.id, permissions });

        mocks.apiKey.getById.mockResolvedValue(apiKey);

        await expect(sut.update(auth, apiKey.id, { permissions: [Permission.AssetCopy] })).rejects.toThrow(
          'Cannot grant permissions you do not have',
        );

        expect(mocks.apiKey.update).not.toHaveBeenCalled();
        expect(mocks.resource.send).not.toHaveBeenCalled();
      });

      it('should allow removing permissions', async () => {
        const auth = AuthFactory.from()
          .apiKey({ permissions: [Permission.ApiKeyUpdate, Permission.AssetRead] })
          .build();
        const apiKey = ApiKeyFactory.create({
          userId: auth.user.id,
          permissions: [Permission.AssetRead, Permission.AssetDelete],
        });

        mocks.apiKey.getById.mockResolvedValue(apiKey);
        mocks.apiKey.update.mockResolvedValue(apiKey);

        // remove Permission.AssetDelete
        await sut.update(auth, apiKey.id, { permissions: [Permission.AssetRead] });

        expect(mocks.apiKey.update).toHaveBeenCalledWith(
          auth.user.id,
          apiKey.id,
          expect.objectContaining({ permissions: [Permission.AssetRead] }),
        );
      });

      it('should allow adding new permissions', async () => {
        const auth = AuthFactory.from()
          .apiKey({ permissions: [Permission.ApiKeyUpdate, Permission.AssetRead, Permission.AssetUpdate] })
          .build();
        const apiKey = ApiKeyFactory.create({ userId: auth.user.id, permissions: [Permission.AssetRead] });

        mocks.apiKey.getById.mockResolvedValue(apiKey);
        mocks.apiKey.update.mockResolvedValue(apiKey);

        // add Permission.AssetUpdate
        await sut.update(auth, apiKey.id, {
          name: apiKey.name,
          permissions: [Permission.AssetRead, Permission.AssetUpdate],
        });

        expect(mocks.apiKey.update).toHaveBeenCalledWith(
          auth.user.id,
          apiKey.id,
          expect.objectContaining({ permissions: [Permission.AssetRead, Permission.AssetUpdate] }),
        );
      });
    });
  });

  describe('rotate', () => {
    it('should throw an error if the key is not found', async () => {
      const auth = AuthFactory.create();
      const id = newUuid();

      mocks.apiKey.getById.mockResolvedValue(void 0);

      await expect(sut.rotate(auth, id)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.apiKey.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should replace the secret of a key', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });

      mocks.crypto.randomBytesAsText.mockReturnValue('super-secret');
      mocks.apiKey.getById.mockResolvedValue(apiKey);
      mocks.apiKey.update.mockResolvedValue(apiKey);

      await expect(sut.rotate(auth, apiKey.id)).resolves.toEqual(
        expect.objectContaining({ secret: 'super-secret', apiKey: expect.objectContaining({ id: apiKey.id }) }),
      );

      expect(mocks.apiKey.update).toHaveBeenCalledWith(auth.user.id, apiKey.id, {
        key: Buffer.from('super-secret (hashed)'),
      });
    });

    it('should tell the owner about the rotated key', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });
      mocks.apiKey.getById.mockResolvedValue(apiKey);
      mocks.apiKey.update.mockResolvedValue(apiKey);

      await sut.rotate(auth, apiKey.id);

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.apiKey(apiKey)] });
    });

    it('should not rotate a key with permissions the session does not have', async () => {
      const auth = AuthFactory.from()
        .session({ permissions: [Permission.ApiKeyRotate] })
        .build();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id, permissions: [Permission.All] });
      mocks.apiKey.getById.mockResolvedValue(apiKey);

      await expect(sut.rotate(auth, apiKey.id)).rejects.toThrow(
        'Cannot rotate an API Key with permissions you do not have',
      );

      expect(mocks.apiKey.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should not rotate a key with permissions the caller does not have', async () => {
      const auth = AuthFactory.from()
        .apiKey({ permissions: [Permission.ApiKeyRotate] })
        .build();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id, permissions: [Permission.All] });

      mocks.apiKey.getById.mockResolvedValue(apiKey);

      await expect(sut.rotate(auth, apiKey.id)).rejects.toThrow(
        'Cannot rotate an API Key with permissions you do not have',
      );

      expect(mocks.apiKey.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it('should throw an error if the key is not found', async () => {
      const auth = AuthFactory.create();
      const id = newUuid();

      mocks.apiKey.getById.mockResolvedValue(void 0);

      await expect(sut.delete(auth, id)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.apiKey.delete).not.toHaveBeenCalledWith(id);
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should delete a key', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });

      mocks.apiKey.getById.mockResolvedValue(apiKey);
      mocks.apiKey.delete.mockResolvedValue();

      await sut.delete(auth, apiKey.id);

      expect(mocks.apiKey.delete).toHaveBeenCalledWith(auth.user.id, apiKey.id);
    });

    it('should tell the owner about the deleted key', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });
      mocks.apiKey.getById.mockResolvedValue(apiKey);
      mocks.apiKey.delete.mockResolvedValue();

      await sut.delete(auth, apiKey.id);
      expectResourceEvents(mocks, { userIds: [auth.user.id], deleted: [Resource.apiKey(apiKey)] });
    });
  });

  describe('getMine', () => {
    it('should not work with a session token', async () => {
      const session = SessionFactory.create();
      const auth = AuthFactory.from().session(session).build();

      mocks.apiKey.getById.mockResolvedValue(void 0);

      await expect(sut.getMine(auth)).rejects.toBeInstanceOf(ForbiddenException);

      expect(mocks.apiKey.getById).not.toHaveBeenCalled();
    });

    it('should throw an error if the key is not found', async () => {
      const apiKey = ApiKeyFactory.create();
      const auth = AuthFactory.from().apiKey(apiKey).build();

      mocks.apiKey.getById.mockResolvedValue(void 0);

      await expect(sut.getMine(auth)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.apiKey.getById).toHaveBeenCalledWith(auth.user.id, apiKey.id);
    });

    it('should get a key by id', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });

      mocks.apiKey.getById.mockResolvedValue(apiKey);

      await sut.getById(auth, apiKey.id);

      expect(mocks.apiKey.getById).toHaveBeenCalledWith(auth.user.id, apiKey.id);
    });
  });

  describe('getById', () => {
    it('should throw an error if the key is not found', async () => {
      const auth = AuthFactory.create();
      const id = newUuid();

      mocks.apiKey.getById.mockResolvedValue(void 0);

      await expect(sut.getById(auth, id)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.apiKey.getById).toHaveBeenCalledWith(auth.user.id, id);
    });

    it('should get a key by id', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });

      mocks.apiKey.getById.mockResolvedValue(apiKey);

      await sut.getById(auth, apiKey.id);

      expect(mocks.apiKey.getById).toHaveBeenCalledWith(auth.user.id, apiKey.id);
    });
  });

  describe('getAll', () => {
    it('should return all the keys for a user', async () => {
      const auth = AuthFactory.create();
      const apiKey = ApiKeyFactory.create({ userId: auth.user.id });

      mocks.apiKey.getByUserId.mockResolvedValue([apiKey]);

      await expect(sut.getAll(auth)).resolves.toHaveLength(1);

      expect(mocks.apiKey.getByUserId).toHaveBeenCalledWith(auth.user.id);
    });
  });
});
