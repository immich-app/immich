import request from 'supertest';
import { GeocoderAdminController } from 'src/controllers/geocoder-admin.controller.js';
import { defaults } from 'src/dtos/config.dto.js';
import { GeocoderPlaceSearch, GeocoderPreset, Permission } from 'src/enum.js';
import { GeocoderPresetService } from 'src/services/geocoder-preset.service.js';
import { GeocoderService } from 'src/services/geocoder.service.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(GeocoderAdminController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(GeocoderService);
  const presetService = mockBaseService(GeocoderPresetService);

  beforeAll(async () => {
    ctx = await controllerSetup(GeocoderAdminController, [
      { provide: GeocoderService, useValue: service },
      { provide: GeocoderPresetService, useValue: presetService },
    ]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    presetService.resetAllMocks();
    ctx.reset();
  });

  const expectPermission = (permission: Permission) =>
    expect(ctx.authenticate).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ adminRoute: true, permission }) }),
    );

  describe('GET /admin/geocoder/status', () => {
    it('should require admin system metadata access to read geocoder status', async () => {
      service.getStatus.mockResolvedValue({
        enabled: false,
        desiredPreset: GeocoderPreset.Cities,
        desiredSelection: null,
        serving: null,
        networkFilesystem: false,
        unsafeLocks: false,
        placeSearch: GeocoderPlaceSearch.Unavailable,
        credits: [],
      });
      await request(ctx.getHttpServer()).get('/admin/geocoder/status').expect(200);
      expectPermission(Permission.SystemMetadataRead);
      expect(service.getStatus).toHaveBeenCalledOnce();
    });
  });

  describe('GET /admin/geocoder/presets', () => {
    it('should pass the Customise overrides to the service', async () => {
      presetService.getPresets.mockResolvedValue({
        freeBytes: null,
        catalogDate: null,
        seedDate: null,
        presets: [],
        constraints: [],
        axes: {} as never,
      });
      await request(ctx.getHttpServer())
        .get('/admin/geocoder/presets')
        .query({ region: 'europe', poiTier: 'major' })
        .expect(200);
      expectPermission(Permission.SystemMetadataRead);
      expect(presetService.getPresets).toHaveBeenCalledWith({ region: 'europe', poiTier: 'major' });
    });

    it('should reject an empty override', async () => {
      await request(ctx.getHttpServer()).get('/admin/geocoder/presets').query({ region: '' }).expect(400);
      expect(presetService.getPresets).not.toHaveBeenCalled();
    });
  });

  it('should cancel the specified download with admin job access', async () => {
    const lastCheck = '2026-10-20T00:00:00.000Z';
    await request(ctx.getHttpServer()).post('/admin/geocoder/download/cancel').send({ lastCheck }).expect(204);
    expectPermission(Permission.JobCreate);
    expect(service.cancelDownload).toHaveBeenCalledWith({ lastCheck });
  });

  describe('POST /admin/geocoder/geocode-requests', () => {
    const body = {
      requestId: '5f6c1b7e-3b0a-4c39-9a3e-0f7d6b8a1c2d',
      preset: GeocoderPreset.Standard,
      customize: defaults.reverseGeocoding.geocoder.customize,
    };

    it('should require admin job creation access', async () => {
      service.createGeocodeRequest.mockResolvedValue({ requestId: body.requestId, queued: false });
      await request(ctx.getHttpServer()).post('/admin/geocoder/geocode-requests').send(body).expect(201);
      expectPermission(Permission.JobCreate);
      expect(service.createGeocodeRequest).toHaveBeenCalledWith(body);
    });

    it.each([
      ['a request ID that is not a UUID', { ...body, requestId: 'abc' }],
      ['a retired preset', { ...body, preset: 'addresses' }],
      ['an unknown preset', { ...body, preset: 'everything' }],
      ['a missing Customise axis', { ...body, customize: { region: null } }],
      ['the hosted search POI tier', { ...body, customize: { ...body.customize, poiTier: 'everything' } }],
    ])('should reject %s', async (_, invalid) => {
      await request(ctx.getHttpServer()).post('/admin/geocoder/geocode-requests').send(invalid).expect(400);
      expect(service.createGeocodeRequest).not.toHaveBeenCalled();
    });
  });
});
