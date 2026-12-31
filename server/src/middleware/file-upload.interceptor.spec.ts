import { CallHandler, ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import express from 'express';
import { Writable } from 'node:stream';
import { of } from 'rxjs';
import request from 'supertest';
import { RouteKey } from 'src/enum.js';
import { FileUploadInterceptor } from 'src/middleware/file-upload.interceptor.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { AssetMediaService } from 'src/services/asset-media.service.js';
import { newStorageRepositoryMock } from 'test/repositories/storage.repository.mock.js';

const setup = () => {
  const storage = newStorageRepositoryMock();
  storage.createWriteStream.mockImplementation(() => new Writable({ write: (_chunk, _encoding, done) => done() }));
  storage.unlink.mockResolvedValue();

  const assetService = {
    canUploadFile: vi.fn().mockReturnValue(true),
    getUploadFolder: vi.fn().mockReturnValue('/data/upload/user-id/ab/cd'),
    getUploadFilename: vi.fn().mockReturnValue('file-id.mp4'),
    onUploadError: vi.fn().mockResolvedValue(undefined),
  };
  const reflector = { get: vi.fn().mockReturnValue(RouteKey.Asset) };

  const sut = new FileUploadInterceptor(
    reflector as unknown as Reflector,
    assetService as unknown as AssetMediaService,
    storage as unknown as StorageRepository,
    LoggingRepository.create(),
  );

  const app = express();
  app.post('/', (req, res) => {
    const context = {
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of(null) };

    sut
      .intercept(context, next)
      .then(() => res.sendStatus(201))
      .catch((error: HttpException) => res.status(error.getStatus()).send({ message: error.message }));
  });

  return { app, storage };
};

describe(FileUploadInterceptor.name, () => {
  describe('intercept', () => {
    it('should reject an empty file and remove it from disk', async () => {
      const { app, storage } = setup();

      const { status, body } = await request(app).post('/').attach('assetData', Buffer.alloc(0), 'empty.mp4');

      expect(status).toBe(400);
      expect(body).toEqual({ message: 'File is empty' });
      expect(storage.unlink).toHaveBeenCalledWith('/data/upload/user-id/ab/cd/file-id.mp4');
    });

    it('should keep a non-empty file on disk', async () => {
      const { app, storage } = setup();

      const { status } = await request(app).post('/').attach('assetData', Buffer.from('data'), 'video.mp4');

      expect(status).toBe(201);
      expect(storage.unlink).not.toHaveBeenCalled();
    });
  });
});
