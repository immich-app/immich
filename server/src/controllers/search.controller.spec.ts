import request from 'supertest';
import { SearchController } from 'src/controllers/search.controller.js';
import { SearchService } from 'src/services/search.service.js';
import { errorDto } from 'test/medium/responses.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(SearchController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(SearchService);

  beforeAll(async () => {
    ctx = await controllerSetup(SearchController, [{ provide: SearchService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('GET /search/places', () => {
    it('should accept language and numeric location bias options', async () => {
      service.searchPlaces.mockResolvedValue([]);
      await request(ctx.getHttpServer())
        .get('/search/places')
        .query({ name: 'Fixture', lang: 'en-GB,fr;q=0.8', lat: 0, lon: -108, zoom: 0 })
        .expect(200, []);
      expect(service.searchPlaces).toHaveBeenCalledWith({
        name: 'Fixture',
        lang: 'en-GB,fr;q=0.8',
        lat: 0,
        lon: -108,
        zoom: 0,
      });
    });

    it.each([
      { lat: 0 },
      { lon: 0 },
      { zoom: 0 },
      { lat: '', lon: '' },
      { lat: ' ', lon: 0 },
      { lat: 0, lon: 0, zoom: '' },
      { lat: 91, lon: 0 },
      { lat: 0, lon: 181 },
      { lat: 0, lon: 0, zoom: 19 },
    ])('should reject an invalid location bias %j', async (bias) => {
      await request(ctx.getHttpServer())
        .get('/search/places')
        .query({ name: 'Fixture', ...bias })
        .expect(400);
      expect(service.searchPlaces).not.toHaveBeenCalled();
    });

    it.each(['en;q=bad', 'en ;q=0.5'])('should reject an invalid language preference %j', async (lang) => {
      await request(ctx.getHttpServer()).get('/search/places').query({ name: 'Fixture', lang }).expect(400);
      expect(service.searchPlaces).not.toHaveBeenCalled();
    });
  });

  describe('GET /search/geo-summary', () => {
    it('should pass the requested groups and limit to the service', async () => {
      const auth = factory.auth();
      const summary = { geocoded: false, countries: [], cities: [], landmarks: [] };
      ctx.authenticate.mockResolvedValue(auth);
      service.getGeoSummary.mockResolvedValue(summary);

      await request(ctx.getHttpServer())
        .get('/search/geo-summary')
        .query({ groups: 'countries,landmarks', limit: 12 })
        .expect(200, summary);

      expect(service.getGeoSummary).toHaveBeenCalledWith(auth, { groups: ['countries', 'landmarks'], limit: 12 });
    });

    it.each([
      { name: 'without groups', query: {} },
      { name: 'with an unknown group', query: { groups: 'streets' } },
      { name: 'with a limit below one', query: { groups: 'cities', limit: 0 } },
    ])('should reject a request $name', async ({ query }) => {
      await request(ctx.getHttpServer()).get('/search/geo-summary').query(query).expect(400);

      expect(service.getGeoSummary).not.toHaveBeenCalled();
    });
  });

  describe('GET /search/landmarks', () => {
    it('should pass the trimmed query, page size and cursor to the service', async () => {
      const auth = factory.auth();
      const page = { items: [], total: 0, nextCursor: null };
      ctx.authenticate.mockResolvedValue(auth);
      service.getLandmarks.mockResolvedValue(page);

      await request(ctx.getHttpServer())
        .get('/search/landmarks')
        .query({ query: ' Paris ', size: 200, cursor: 'next' })
        .expect(200, page);

      expect(service.getLandmarks).toHaveBeenCalledWith(auth, { query: 'Paris', size: 200, cursor: 'next' });
    });

    it('should default the page size', async () => {
      ctx.authenticate.mockResolvedValue(factory.auth());
      service.getLandmarks.mockResolvedValue({ items: [], total: 0, nextCursor: null });

      await request(ctx.getHttpServer()).get('/search/landmarks').expect(200);

      expect(service.getLandmarks).toHaveBeenCalledWith(expect.anything(), { size: 250 });
    });

    it.each([
      { name: 'with a page size below one', query: { size: 0 } },
      { name: 'with a page size above 1000', query: { size: 1001 } },
      { name: 'with an empty cursor', query: { cursor: '' } },
    ])('should reject a request $name', async ({ query }) => {
      await request(ctx.getHttpServer()).get('/search/landmarks').query(query).expect(400);

      expect(service.getLandmarks).not.toHaveBeenCalled();
    });
  });

  describe('POST /search/metadata', () => {
    it('should reject page as a string', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/search/metadata').send({ page: 'abc' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['page'], message: 'Invalid input: expected number, received string' }]),
      );
    });

    it('should reject page as a negative number', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/search/metadata').send({ page: -10 });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['page'], message: 'Too small: expected number to be >=1' }]),
      );
    });

    it('should reject page as 0', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/search/metadata').send({ page: 0 });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['page'], message: 'Too small: expected number to be >=1' }]),
      );
    });

    it('should reject size as a string', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/search/metadata').send({ size: 'abc' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['size'], message: 'Invalid input: expected number, received string' }]),
      );
    });

    it('should reject an invalid size', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/search/metadata').send({ size: -1 });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['size'], message: 'Too small: expected number to be >=1' }]),
      );
    });

    it('should reject an visibility as not an enum', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ visibility: 'immich' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['visibility'], message: expect.stringContaining('Invalid option: expected one of') },
        ]),
      );
    });

    it('should reject an isFavorite as not a boolean', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ isFavorite: 'immich' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['isFavorite'], message: 'Invalid input: expected boolean, received string' },
        ]),
      );
    });

    it('should reject an isEncoded as not a boolean', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ isEncoded: 'immich' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['isEncoded'], message: 'Invalid input: expected boolean, received string' },
        ]),
      );
    });

    it('should reject an isOffline as not a boolean', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ isOffline: 'immich' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([
          { path: ['isOffline'], message: 'Invalid input: expected boolean, received string' },
        ]),
      );
    });

    it('should reject an isMotion as not a boolean', async () => {
      const { status, body } = await request(ctx.getHttpServer()).post('/search/metadata').send({ isMotion: 'immich' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['isMotion'], message: 'Invalid input: expected boolean, received string' }]),
      );
    });

    it('should reject a deprecated field combined with a new structure field', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ filter: {}, city: 'Oslo' });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['city'], message: 'Deprecated field city cannot be combined with filter' }]),
      );
    });

    it('should reject an unknown key in the filter', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ filter: { previewPath: { eq: 'preview.webp' } } });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['filter'], message: 'Unrecognized key: "previewPath"' }]),
      );
    });

    it('should reject a nested or', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ filter: { or: [{ or: [{ city: { eq: 'Oslo' } }] }] } });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['filter', 'or', 0], message: 'Unrecognized key: "or"' }]),
      );
    });

    it('should reject an empty or branch', async () => {
      const { status, body } = await request(ctx.getHttpServer())
        .post('/search/metadata')
        .send({ filter: { or: [{}] } });
      expect(status).toBe(400);
      expect(body).toEqual(
        errorDto.validationError([{ path: ['filter', 'or', 0], message: 'At least one filter condition is required' }]),
      );
    });

    describe('POST /search/random', () => {
      it('should reject if withStacked is not a boolean', async () => {
        const { status, body } = await request(ctx.getHttpServer())
          .post('/search/random')
          .send({ withStacked: 'immich' });
        expect(status).toBe(400);
        expect(body).toEqual(
          errorDto.validationError([
            { path: ['withStacked'], message: 'Invalid input: expected boolean, received string' },
          ]),
        );
      });

      it('should reject if withPeople is not a boolean', async () => {
        const { status, body } = await request(ctx.getHttpServer())
          .post('/search/random')
          .send({ withPeople: 'immich' });
        expect(status).toBe(400);
        expect(body).toEqual(
          errorDto.validationError([
            { path: ['withPeople'], message: 'Invalid input: expected boolean, received string' },
          ]),
        );
      });
    });

    describe('POST /search/person', () => {
      it('should require a name', async () => {
        const { status, body } = await request(ctx.getHttpServer()).get('/search/person').send({});
        expect(status).toBe(400);
        expect(body).toEqual(
          errorDto.validationError([{ path: ['name'], message: 'Invalid input: expected string, received undefined' }]),
        );
      });
    });

    describe('GET /search/places', () => {
      it('should require a name', async () => {
        const { status, body } = await request(ctx.getHttpServer()).get('/search/places').send({});
        expect(status).toBe(400);
        expect(body).toEqual(
          errorDto.validationError([{ path: ['name'], message: 'Invalid input: expected string, received undefined' }]),
        );
      });
    });

    describe('GET /search/suggestions', () => {
      it('should require a type', async () => {
        const { status, body } = await request(ctx.getHttpServer()).get('/search/suggestions').send({});
        expect(status).toBe(400);
        expect(body).toEqual(
          errorDto.validationError([
            { path: ['type'], message: expect.stringContaining('Invalid option: expected one of') },
          ]),
        );
      });
    });
  });
});
