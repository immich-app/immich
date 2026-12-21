import request from 'supertest';
import { VideoStreamController } from 'src/controllers/video-stream.controller.js';
import { ImmichHeader } from 'src/enum.js';
import { HlsService } from 'src/services/hls.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(VideoStreamController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(HlsService);
  const path = `/assets/${factory.uuid()}/video/stream`;

  beforeAll(async () => {
    ctx = await controllerSetup(VideoStreamController, [{ provide: HlsService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('GET /assets/:id/video/stream/:sessionId/:variantIndex/playlist.m3u8', () => {
    const url = `/assets/${factory.uuid()}/video/stream/${factory.uuid()}/0/playlist.m3u8`;

    it('should reject a non-numeric position header', async () => {
      const { status, body } = await request(ctx.getHttpServer()).get(url).set(ImmichHeader.HlsPosition, 'abc');
      expect(status).toBe(400);
      expect(body).toEqual(
        factory.responses.validationError([
          { path: [ImmichHeader.HlsPosition], message: 'Invalid input: expected number, received NaN' },
        ]),
      );
      expect(service.getMediaPlaylist).not.toHaveBeenCalled();
    });

    it('should pass the position header to the service as a number', async () => {
      service.getMediaPlaylist.mockResolvedValue('#EXTM3U');
      const { status } = await request(ctx.getHttpServer()).get(url).set(ImmichHeader.HlsPosition, '12.5');
      expect(status).toBe(200);
      expect(service.getMediaPlaylist).toHaveBeenCalledWith(undefined, expect.any(String), expect.any(String), 0, 12.5);
    });
  });

  it('allows the receiver to read authenticated HLS playlists across origins', async () => {
    ctx.authenticate.mockResolvedValue(factory.auth({ session: { explicit: true } }));
    service.getMainPlaylist.mockResolvedValue('#EXTM3U\n');
    const response = await request(ctx.getHttpServer()).get(`${path}/main.m3u8?sessionKey=cast-token`);
    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(response.headers['content-type']).toContain('mpegurl');
  });

  it('does not relax origin policy for normal browser requests', async () => {
    ctx.authenticate.mockResolvedValue(factory.auth({ session: { explicit: false } }));
    service.getMainPlaylist.mockResolvedValue('#EXTM3U\n');
    const response = await request(ctx.getHttpServer()).get(`${path}/main.m3u8`);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows cleanup preflight and deletes the HLS session', async () => {
    const sessionId = factory.uuid();
    const url = `${path}/${sessionId}?sessionKey=cast-token`;
    const preflight = await request(ctx.getHttpServer()).options(url).set('Access-Control-Request-Method', 'DELETE');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('*');
    expect(preflight.headers['access-control-allow-methods']).toContain('DELETE');
    ctx.authenticate.mockResolvedValue(factory.auth({ session: { explicit: true } }));
    const response = await request(ctx.getHttpServer()).delete(url);
    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(service.endSession).toHaveBeenCalledWith(expect.anything(), expect.any(String), sessionId);
  });
});
