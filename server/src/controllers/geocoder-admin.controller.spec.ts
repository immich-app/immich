import request from 'supertest';
import { GeocoderAdminController } from 'src/controllers/geocoder-admin.controller.js';
import { GeocoderPreset, Permission } from 'src/enum.js';
import { GeocoderService } from 'src/services/geocoder.service.js';
import { controllerSetup, mockBaseService } from 'test/utils.js';

it('requires admin system metadata access to read geocoder status', async () => {
  const service = mockBaseService(GeocoderService);
  const ctx = await controllerSetup(GeocoderAdminController, [{ provide: GeocoderService, useValue: service }]);
  try {
    service.getStatus.mockResolvedValue({
      enabled: false,
      desiredPreset: GeocoderPreset.Cities,
      desiredSelection: null,
      serving: null,
      networkFilesystem: false,
    });
    await request(ctx.getHttpServer()).get('/admin/geocoder/status').expect(200);
    expect(ctx.authenticate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ adminRoute: true, permission: Permission.SystemMetadataRead }),
      }),
    );
    expect(service.getStatus).toHaveBeenCalledOnce();
  } finally {
    await ctx.close();
  }
});
