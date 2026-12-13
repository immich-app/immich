import {
  AssetVisibility,
  downloadAsset,
  getAssetMetadata,
  getConfig,
  getMySharedLink,
  getMyUser,
  LoginResponseDto,
  SharedLinkType,
  updateConfig,
} from '@immich/sdk';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { Socket } from 'socket.io-client';
import { createUserDto } from 'src/fixtures.js';
import { errorDto } from 'src/responses.js';
import { app, asBearerAuth, baseUrl, testAssetDir, utils } from 'src/utils.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const makeAssetData = ({
  filename = 'test-image.jpg',
  livePhotoVideoId,
  visibility,
}: { filename?: string; livePhotoVideoId?: string; visibility?: string } = {}) =>
  [
    `original-file-name="${filename}"`,
    'file-created-at="2025-01-02T00:00:00.000Z"',
    'file-modified-at="2025-01-01T00:00:00.000Z"',
    'is-favorite',
    'i-cloud-id="example-icloud-id"',
    ...(livePhotoVideoId ? [`live-photo-video-id="${livePhotoVideoId}"`] : []),
    ...(visibility ? [`visibility=${visibility}`] : []),
  ].join(', ');

const digest = (content: Buffer) => `sha=:${utils.sha1(content)}:`;

const post = (body: Buffer, headers: Record<string, string>) =>
  request(app)
    .post('/uploads')
    .set({ 'X-Immich-Asset-Data': makeAssetData(), 'Repr-Digest': digest(body), ...headers })
    .send(body);

const start = (token: string, body: Buffer, headers: Record<string, string> = {}) =>
  post(body, {
    Authorization: `Bearer ${token}`,
    'Upload-Draft-Interop-Version': '11',
    'Upload-Complete': '?1',
    ...headers,
  });

const startPartial = async (token: string, content: Buffer, sent: number) => {
  const { headers } = await start(token, content.subarray(0, sent), {
    'Repr-Digest': digest(content),
    'Upload-Complete': '?0',
    'Upload-Length': String(content.byteLength),
  });
  return headers['location'];
};

const append = (token: string, resource: string, offset: number, body: Buffer, headers: Record<string, string> = {}) =>
  request(baseUrl)
    .patch(resource)
    .set({
      Authorization: `Bearer ${token}`,
      'Upload-Draft-Interop-Version': '11',
      'Upload-Offset': String(offset),
      'Upload-Complete': '?0',
      'Content-Type': 'application/partial-upload',
      ...headers,
    })
    .send(body);

const getOffset = (token: string, resource: string) =>
  request(baseUrl)
    .head(resource)
    .set({ Authorization: `Bearer ${token}`, 'Upload-Draft-Interop-Version': '11' });

const rawRequest = (token: string, path: string, headers: Record<string, string>) =>
  httpRequest(`${baseUrl}${path}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Upload-Draft-Interop-Version': '11', ...headers },
  });

const inconsistentLength = {
  type: 'https://iana.org/assignments/http-problem-types#inconsistent-upload-length',
  title: 'inconsistent length values for upload',
};

describe('/uploads', () => {
  let websocket: Socket;
  let admin: LoginResponseDto;
  let user: LoginResponseDto;
  let quotaUser: LoginResponseDto;

  beforeAll(async () => {
    await utils.resetDatabase();
    admin = await utils.adminSetup({ onboarding: false });
    websocket = await utils.connectWebsocket(admin.accessToken);
    user = await utils.userSetup(admin.accessToken, createUserDto.user1);
    quotaUser = await utils.userSetup(admin.accessToken, createUserDto.userQuota);
  });

  afterAll(() => {
    utils.disconnectWebsocket(websocket);
  });

  describe('startUpload', () => {
    it('should accept the final RFC, which has no interop version', async () => {
      const content = randomBytes(1024);
      const headers = { Authorization: `Bearer ${user.accessToken}` };
      const created = await post(Buffer.alloc(0), {
        ...headers,
        'Repr-Digest': digest(content),
        'Upload-Complete': '?0',
        'Upload-Length': '1024',
      });
      const resource = created.headers['location'];

      const appended = await request(baseUrl)
        .patch(resource)
        .set({
          ...headers,
          'Upload-Offset': '0',
          'Upload-Complete': '?1',
          'Content-Type': 'application/partial-upload',
        })
        .send(content);
      const offset = await request(baseUrl).head(resource).set(headers);

      expect(created.status).toBe(201);
      expect(created.headers['upload-complete']).toBe('?0');
      expect(appended.body).toEqual({ id: resource.replace('/api/uploads/', ''), status: 'created' });
      expect(offset.headers['upload-complete']).toBe('?1');
    });

    it('should create a complete upload with Upload-Complete: ?1', async () => {
      const content = await readFile(join(testAssetDir, 'formats/jpg/el_torcal_rocks.jpg'));

      const { status, headers, body } = await start(admin.accessToken, content);

      expect(status).toBe(200);
      expect(headers['upload-complete']).toBe('?1');
      expect(body).toEqual({ id: expect.any(String), status: 'created' });

      await utils.waitForWebsocketEvent({ event: 'assetUpload', id: body.id });
      const asset = await utils.getAssetInfo(admin.accessToken, body.id);
      expect(asset).toEqual(
        expect.objectContaining({
          id: body.id,
          ownerId: admin.userId,
          exifInfo: expect.objectContaining({ fileSizeInByte: content.byteLength }),
          originalFileName: 'test-image.jpg',
          fileModifiedAt: '2025-01-01T00:00:00.000Z',
          isFavorite: true,
          visibility: 'timeline',
        }),
      );
      const metadata = await getAssetMetadata({ id: body.id }, { headers: asBearerAuth(admin.accessToken) });
      expect(metadata).toContainEqual(
        expect.objectContaining({ key: 'mobile-app', value: { iCloudId: 'example-icloud-id' } }),
      );
      const downloaded = await downloadAsset({ id: body.id }, { headers: asBearerAuth(admin.accessToken) });
      expect(content.compare(await downloaded.bytes())).toBe(0);
    });

    it('should upload with the given visibility', async () => {
      const { body } = await start(admin.accessToken, randomBytes(1024), {
        'X-Immich-Asset-Data': makeAssetData({ visibility: 'archive' }),
      });

      const asset = await utils.getAssetInfo(admin.accessToken, body.id);
      expect(asset.visibility).toBe('archive');
    });

    it('should attach a sidecar uploaded before completion', async () => {
      const content = await readFile(join(testAssetDir, 'formats/png/density_plot.png'));
      const resource = await startPartial(admin.accessToken, content, content.byteLength);

      const sidecar = await request(baseUrl)
        .put(`${resource}/sidecar`)
        .set({ Authorization: `Bearer ${admin.accessToken}`, 'Content-Type': 'application/xml' })
        .send(
          '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
            '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="4"/></rdf:RDF></x:xmpmeta>',
        );
      const { body } = await append(admin.accessToken, resource, content.byteLength, Buffer.alloc(0), {
        'Upload-Complete': '?1',
      });

      expect(sidecar.status).toBe(204);
      await utils.waitForWebsocketEvent({ event: 'assetUpload', id: body.id });
      const asset = await utils.getAssetInfo(admin.accessToken, body.id);
      expect(asset.exifInfo?.rating).toBe(4);
    });

    it('should restart a partial upload from a resumable duplicate', async () => {
      const content = randomBytes(1024);
      const resource = await startPartial(user.accessToken, content, 512);

      const { status, body } = await start(user.accessToken, content);

      expect(status).toBe(200);
      expect(body).toEqual({ id: resource.replace('/api/uploads/', ''), status: 'created' });
      const downloaded = await downloadAsset({ id: body.id }, { headers: asBearerAuth(user.accessToken) });
      expect(content.compare(await downloaded.bytes())).toBe(0);
    });

    it('should reject a conventional upload with a different length than the partial upload it would overwrite', async () => {
      const content = randomBytes(1024);
      const partial = await start(user.accessToken, Buffer.alloc(0), {
        'Repr-Digest': digest(content),
        'Upload-Complete': '?0',
        'Upload-Length': '1',
      });

      const { status, body } = await post(content, { Authorization: `Bearer ${user.accessToken}` });

      expect(status).toBe(400);
      expect(body).toEqual(inconsistentLength);
      const offset = await getOffset(user.accessToken, partial.headers['location']);
      expect(offset.status).toBe(404);
    });

    it.each([
      ['Upload-Complete: ?1 with a different Upload-Length', { 'Upload-Length': '2000' }],
      ['more content than Upload-Length', { 'Upload-Complete': '?0', 'Upload-Length': '500' }],
    ])('should reject %s', async (_, headers) => {
      const { status, headers: response, body } = await start(user.accessToken, randomBytes(1000), headers);

      expect(status).toBe(400);
      expect(response['upload-complete']).toBe('?0');
      expect(response['content-type']).toBe('application/problem+json; charset=utf-8');
      expect(body).toEqual(inconsistentLength);
    });

    it('should not create an upload for a duplicate asset', async () => {
      const content = randomBytes(1024);
      const existing = await start(user.accessToken, content);

      const { status, headers, body } = await start(user.accessToken, Buffer.alloc(0), {
        'Repr-Digest': digest(content),
        'Upload-Complete': '?0',
        'Upload-Length': '1024',
      });

      expect(status).toBe(200);
      expect(headers['upload-complete']).toBe('?1');
      expect(headers['location']).toBeUndefined();
      expect(body).toEqual({ id: existing.body.id, status: 'duplicate' });
    });

    it('should reject an incomplete upload without a length and report the limits', async () => {
      const { status, headers } = await start(user.accessToken, randomBytes(16), { 'Upload-Complete': '?0' });

      expect(status).toBe(400);
      expect(headers['upload-complete']).toBe('?0');
      expect(headers['upload-limit']).toEqual('min-size=1, max-age=259200');
    });

    it.each([
      {
        type: 'an album',
        link: async (seedId: string) => {
          const album = await utils.createAlbum(admin.accessToken, { albumName: 'shared upload', assetIds: [seedId] });
          const { key } = await utils.createSharedLink(admin.accessToken, {
            type: SharedLinkType.Album,
            albumId: album.id,
            allowUpload: true,
          });
          const assetIds = async () => {
            const { assets } = await utils.searchAssets(admin.accessToken, { albumIds: [album.id] });
            return assets.items.map(({ id }) => id);
          };
          return { key, assetIds };
        },
      },
      {
        type: 'an individual',
        link: async (seedId: string) => {
          const { key } = await utils.createSharedLink(admin.accessToken, {
            type: SharedLinkType.Individual,
            assetIds: [seedId],
            allowUpload: true,
          });
          const assetIds = async () => {
            const { assets } = await getMySharedLink({ key });
            return assets.map(({ id }) => id);
          };
          return { key, assetIds };
        },
      },
    ])('should add uploads through $type shared link to it, including duplicates', async ({ link }) => {
      const seed = await start(admin.accessToken, randomBytes(1024));
      const existingContent = randomBytes(1024);
      const existing = await start(admin.accessToken, existingContent);
      const { key, assetIds } = await link(seed.body.id);
      const uploadWithLink = (content: Buffer) =>
        post(content, { 'Upload-Draft-Interop-Version': '11', 'Upload-Complete': '?1' }).query({ key });

      const created = await uploadWithLink(randomBytes(1024));
      const duplicate = await uploadWithLink(existingContent);

      expect(created.body).toEqual({ id: expect.any(String), status: 'created' });
      expect(duplicate.headers['upload-complete']).toBe('?1');
      expect(duplicate.body).toEqual({ id: existing.body.id, status: 'duplicate' });
      expect(new Set(await assetIds())).toEqual(new Set([seed.body.id, created.body.id, existing.body.id]));
    });

    it.each([
      [
        'a single request',
        (content: Buffer) => start(user.accessToken, content, { 'Repr-Digest': digest(randomBytes(16)) }),
      ],
      [
        'a completing append',
        async (content: Buffer) => {
          const resource = await startPartial(user.accessToken, randomBytes(content.byteLength), 0);
          return append(user.accessToken, resource, 0, content, { 'Upload-Complete': '?1' });
        },
      ],
    ])('should reject a checksum mismatch on %s', async (_, upload) => {
      const { status, body } = await upload(randomBytes(1024));

      expect(status).toBe(400);
      expect(body).toEqual(errorDto.badRequest('File on server does not match provided checksum'));
    });

    it.each([
      { target: 'own video', filename: 'motion-photo.mp4', linked: true },
      { target: 'own photo', filename: 'photo.jpg', linked: false },
    ])('should link a live photo to $target only if it is an own video', async ({ filename, linked }) => {
      const targetResponse = await start(user.accessToken, randomBytes(1024), {
        'X-Immich-Asset-Data': makeAssetData({ filename }),
      });
      const imageResponse = await start(user.accessToken, randomBytes(1024), {
        'X-Immich-Asset-Data': makeAssetData({ livePhotoVideoId: targetResponse.body.id }),
      });

      const [target, image] = await Promise.all([
        utils.getAssetInfo(user.accessToken, targetResponse.body.id),
        utils.getAssetInfo(user.accessToken, imageResponse.body.id),
      ]);
      expect(image.livePhotoVideoId).toBe(linked ? target.id : null);
      expect(target.visibility).toBe(linked ? AssetVisibility.Hidden : AssetVisibility.Timeline);
    });

    it("should reject a live photo linked to another user's video", async () => {
      const video = await start(admin.accessToken, randomBytes(1024), {
        'X-Immich-Asset-Data': makeAssetData({ filename: 'motion-photo.mp4' }),
      });

      const { status, body } = await start(user.accessToken, randomBytes(1024), {
        'X-Immich-Asset-Data': makeAssetData({ livePhotoVideoId: video.body.id }),
      });

      expect(status).toBe(400);
      expect(body).toEqual(errorDto.badRequest('Not found or no asset.update access'));
    });
  });

  describe('an upload of a file that was finished another way', () => {
    it('should answer with the existing asset and remove the upload', async () => {
      const content = randomBytes(1024);
      const resource = await startPartial(user.accessToken, content, 512);
      const conventional = await utils.createAsset(user.accessToken, {
        assetData: { bytes: content, filename: 'test-image.jpg' },
      });

      const { body } = await append(user.accessToken, resource, 512, content.subarray(512), {
        'Upload-Complete': '?1',
      });

      expect(body).toEqual({ id: conventional.id, status: 'duplicate' });
      const offset = await getOffset(user.accessToken, resource);
      expect(offset.status).toBe(404);
    });
  });

  describe("another user's upload", () => {
    let uploadResource: string;

    beforeAll(async () => {
      uploadResource = await startPartial(user.accessToken, randomBytes(200), 200);
    });

    it.each([
      ['PATCH', () => append(admin.accessToken, uploadResource, 200, Buffer.alloc(0))],
      ['HEAD', () => getOffset(admin.accessToken, uploadResource)],
      ['DELETE', () => request(baseUrl).delete(uploadResource).set('Authorization', `Bearer ${admin.accessToken}`)],
    ])('should not be found for %s', async (_, send) => {
      const { status } = await send();

      expect(status).toBe(404);
    });

    it("should not abort the owner's request in progress", async () => {
      const content = randomBytes(2000);
      const resource = await startPartial(user.accessToken, content, 0);
      const req = rawRequest(user.accessToken, resource, {
        'Upload-Complete': '?1',
        'Upload-Offset': '0',
        'Content-Length': '2000',
        'Content-Type': 'application/partial-upload',
      });
      const ownerStatus = new Promise<number | undefined>((resolve) => {
        req.on('response', (res) => resolve(res.statusCode));
        req.on('error', () => resolve(undefined));
      });
      req.write(content.subarray(0, 1000));
      await setTimeout(50);

      const otherRequest = Promise.resolve(getOffset(admin.accessToken, resource));
      await setTimeout(50);
      req.end(content.subarray(1000));

      expect(await ownerStatus).toBe(200);
      const { status } = await otherRequest;
      expect(status).toBe(404);
    });
  });

  describe('a shared link', () => {
    let key: string;
    let ownerUpload: string;
    let ownerAssetId: string;

    beforeAll(async () => {
      const seed = await start(user.accessToken, randomBytes(1024));
      ({ key } = await utils.createSharedLink(user.accessToken, {
        type: SharedLinkType.Individual,
        assetIds: [seed.body.id],
        allowUpload: true,
      }));
      ownerUpload = await startPartial(user.accessToken, randomBytes(200), 100);
      const asset = await start(user.accessToken, randomBytes(1024));
      ownerAssetId = asset.body.id;
    });

    it("should not reach the owner's own upload", async () => {
      const { status } = await request(baseUrl).delete(ownerUpload).query({ key });

      expect(status).toBe(404);
    });

    it("should not reach the owner's assets outside the link", async () => {
      const { status } = await request(baseUrl).head(`/api/uploads/${ownerAssetId}`).query({ key });

      expect(status).toBe(404);
    });

    it('should resume and complete its own upload', async () => {
      const content = randomBytes(1000);
      const created = await post(content.subarray(0, 400), {
        'Repr-Digest': digest(content),
        'Upload-Complete': '?0',
        'Upload-Length': '1000',
      }).query({ key });
      const resource = created.headers['location'];

      const completed = await request(baseUrl)
        .patch(resource)
        .query({ key })
        .set({ 'Upload-Offset': '400', 'Upload-Complete': '?1', 'Content-Type': 'application/partial-upload' })
        .send(content.subarray(400));
      const status = await request(baseUrl).head(resource).query({ key });

      expect(completed.body).toEqual({ id: resource.replace('/api/uploads/', ''), status: 'created' });
      expect(status.headers['upload-complete']).toBe('?1');
    });

    it("should conflict with the owner's upload of the same file", async () => {
      const content = randomBytes(1000);
      await startPartial(user.accessToken, content, 100);

      const { status, body } = await post(content, { 'Upload-Complete': '?1' }).query({ key });

      expect(status).toBe(409);
      expect(body).toEqual({ message: 'Another upload of this file is in progress' });
    });
  });

  describe('resumeUpload', () => {
    const content = randomBytes(150_000);
    const chunks = [content.subarray(10_000, 100_000), content.subarray(100_000)];
    let uploadResource: string;

    beforeAll(async () => {
      uploadResource = await startPartial(admin.accessToken, content, 10_000);
    });

    it('should append data with correct offset', async () => {
      const { status, headers } = await append(admin.accessToken, uploadResource, 10_000, chunks[0]);

      expect(status).toBe(204);
      expect(headers['upload-complete']).toBe('?0');

      const offset = await getOffset(admin.accessToken, uploadResource);
      expect(offset.headers['upload-offset']).toBe('100000');
    });

    it.each([
      ['a different length', { 'Upload-Length': '2000' }, Buffer.alloc(0)],
      ['a completion short of the declared length', { 'Upload-Complete': '?1' }, randomBytes(100)],
      ['content past the declared length', {}, randomBytes(1001)],
    ])('should reject and deactivate an append with %s', async (_, headers, body) => {
      const resource = await startPartial(admin.accessToken, randomBytes(1000), 0);

      const response = await append(admin.accessToken, resource, 0, body, headers);

      expect(response.status).toBe(400);
      expect(response.body).toEqual(inconsistentLength);
      const offset = await getOffset(admin.accessToken, resource);
      expect(offset.status).toBe(404);
    });

    it('should reject an append that is not application/partial-upload', async () => {
      const { status, headers } = await append(admin.accessToken, uploadResource, 0, randomBytes(100), {
        'Content-Type': 'application/octet-stream',
      });

      expect(status).toBe(415);
      expect(headers['upload-complete']).toBe('?0');
    });

    it('should reject append with mismatching offset', async () => {
      const { status, headers, body } = await append(admin.accessToken, uploadResource, 10_000, randomBytes(100));

      expect(status).toBe(409);
      expect(headers['upload-offset']).toBe('100000');
      expect(body).toEqual({
        type: 'https://iana.org/assignments/http-problem-types#mismatching-upload-offset',
        title: 'offset from request does not match offset of resource',
        'expected-offset': 100_000,
        'provided-offset': 10_000,
      });
    });

    it('should complete upload with Upload-Complete: ?1', async () => {
      const { status, headers, body } = await append(admin.accessToken, uploadResource, 100_000, chunks[1], {
        'Upload-Complete': '?1',
      });

      expect(status).toBe(200);
      expect(headers['upload-complete']).toBe('?1');
      expect(body).toEqual({ id: uploadResource.replace('/api/uploads/', ''), status: 'created' });
      const offset = await getOffset(admin.accessToken, uploadResource);
      expect(offset.status).toBe(204);
      expect(offset.headers).toMatchObject({
        'upload-complete': '?1',
        'upload-offset': '150000',
        'upload-length': '150000',
      });
    });

    it('should respond with the existing asset when appending to a completed upload', async () => {
      const { status, headers, body } = await append(admin.accessToken, uploadResource, 2750, randomBytes(100));

      expect(status).toBe(200);
      expect(headers['upload-complete']).toBe('?1');
      expect(body).toEqual({ id: uploadResource.replace('/api/uploads/', ''), status: 'duplicate' });
    });

    it('should abort previous request on new request for same asset', async () => {
      const content = randomBytes(10_000);

      const resource = await startPartial(user.accessToken, content, 0);

      const didAbort = new Promise<boolean>((resolve, reject) => {
        const req = rawRequest(user.accessToken, resource, {
          'Upload-Complete': '?1',
          'Upload-Offset': '0',
          'Content-Length': '10000',
          'Content-Type': 'application/partial-upload',
        });
        req.on('response', (res) => res.on('close', () => resolve(false)));
        req.on('error', (error) => (error.message === 'socket hang up' ? resolve(true) : reject(error)));
        req.write(content.subarray(0, 2000));
      });

      await setTimeout(50);

      const offset = await getOffset(user.accessToken, resource);
      expect(offset.headers['upload-offset']).toBe('2000');

      expect(await didAbort).toBe(true);

      const completed = await append(user.accessToken, resource, 2000, content.subarray(2000), {
        'Upload-Complete': '?1',
      });

      const downloaded = await downloadAsset({ id: completed.body.id }, { headers: asBearerAuth(user.accessToken) });
      expect(content.compare(await downloaded.bytes())).toBe(0);
    });
  });

  describe('cancelUpload', () => {
    it('should reject attempt to delete completed asset', async () => {
      const created = await start(user.accessToken, randomBytes(1000));

      const { status, body } = await request(app)
        .delete(`/uploads/${created.body.id}`)
        .set('Authorization', `Bearer ${user.accessToken}`);

      expect(status).toBe(400);
      expect(body).toEqual(errorDto.badRequest('Upload is already complete'));
    });

    it('should release the quota of an upload cancelled with DELETE but keep it for a completed one', async () => {
      const resource = await startPartial(quotaUser.accessToken, randomBytes(200), 200);
      const before = await getMyUser({ headers: asBearerAuth(quotaUser.accessToken) });
      expect(before.quotaUsageInBytes).toBe(200);

      const { status } = await request(baseUrl)
        .delete(resource)
        .set('Authorization', `Bearer ${quotaUser.accessToken}`);

      expect(status).toBe(204);
      const offset = await getOffset(quotaUser.accessToken, resource);
      expect(offset.status).toBe(404);
      const after = await getMyUser({ headers: asBearerAuth(quotaUser.accessToken) });
      expect(after.quotaUsageInBytes).toBe(0);

      await start(quotaUser.accessToken, randomBytes(200));
      const completed = await getMyUser({ headers: asBearerAuth(quotaUser.accessToken) });
      expect(completed.quotaUsageInBytes).toBe(200);
    });
  });

  describe('getUploadStatus', () => {
    it('should retrieve upload offset with HEAD request', async () => {
      const resource = await startPartial(user.accessToken, randomBytes(512), 512);

      const { status, headers } = await getOffset(user.accessToken, resource);

      expect(status).toBe(204);
      expect(headers['upload-offset']).toBe('512');
      expect(headers['upload-complete']).toBe('?0');
      expect(headers['upload-length']).toBe('512');
      const [, maxAge] = /^min-size=1, max-age=(\d+)$/.exec(headers['upload-limit'])!;
      expect(Number(maxAge)).toBeLessThanOrEqual(259_200);
      expect(Number(maxAge)).toBeGreaterThan(259_200 - 600);
      expect(headers['cache-control']).toBe('no-store');
    });
  });

  describe('getUploadOptions', () => {
    afterAll(() => utils.resetAdminConfig(admin.accessToken));

    it('should include upload limits in response', async () => {
      const { status, headers } = await request(app).options('/uploads');

      expect(status).toBe(200);
      expect(headers['accept-patch']).toBe('application/partial-upload');
      expect(headers['upload-limit']).toEqual('min-size=1, max-age=259200');
    });

    it('should announce the configured limits and reject an upload over the maximum size', async () => {
      const headers = asBearerAuth(admin.accessToken);
      const config = await getConfig({ headers });
      const upload = { ...config.upload, maxSize: 1000, maxAppendSize: 500, maxAge: 3600 };
      await updateConfig({ adminConfigDto: { ...config, upload } }, { headers });

      const options = await request(app).options('/uploads');
      const { status } = await start(user.accessToken, Buffer.alloc(0), {
        'Upload-Complete': '?0',
        'Upload-Length': '1001',
      });

      expect(options.headers['upload-limit']).toEqual('max-size=1000, min-size=1, max-append-size=500, max-age=3600');
      expect(status).toBe(400);
    });
  });
});
