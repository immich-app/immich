import { randomUUID } from 'node:crypto';
import { JobName, SourceType } from 'src/enum.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { UserAdminService } from 'src/services/user-admin.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

describe(UserAdminService.name, () => {
  it('clears AI results for the excluded account and preserves its originals, manual faces, and other accounts', async () => {
    const database = await getKyselyDB();
    const { sut, ctx } = newMediumService(UserAdminService, {
      database,
      real: [DatabaseRepository, UserRepository],
      mock: [JobRepository, LoggingRepository],
    });
    ctx.getMock(JobRepository).queue.mockResolvedValue();

    const { user: target } = await ctx.newUser();
    const { user: other } = await ctx.newUser({ isAdmin: true });
    const embedding = JSON.stringify([1, ...Array.from({ length: 511 }, () => 0)]);
    const date = new Date('2026-01-01T00:00:00Z');

    const seedResults = async (ownerId: string) => {
      const { result: asset } = await ctx.newAsset({ ownerId, duplicateId: randomUUID() });
      const { person } = await ctx.newPerson({ ownerId, thumbnailPath: `/data/thumbs/${ownerId}.jpg` });
      const { assetFace } = await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId });
      await ctx.newAssetOcr([{ assetId: asset.id, text: 'receipt', textScore: 0.9 }]);
      await database.insertInto('smart_search').values({ assetId: asset.id, embedding }).execute();
      await database.insertInto('face_search').values({ faceId: assetFace.id, embedding }).execute();
      await database
        .insertInto('asset_job_status')
        .values({
          assetId: asset.id,
          ocrAt: date,
          facesRecognizedAt: date,
          duplicatesDetectedAt: date,
          metadataExtractedAt: date,
        })
        .execute();
      return { asset, person, assetFace };
    };

    const excluded = await seedResults(target.id);
    const unaffected = await seedResults(other.id);
    const { assetFace: manualFace } = await ctx.newAssetFace({
      assetId: excluded.asset.id,
      sourceType: SourceType.Manual,
    });
    await database.insertInto('face_search').values({ faceId: manualFace.id, embedding }).execute();

    const auth = factory.auth({ user: { id: other.id, isAdmin: true } });
    await expect(sut.update(auth, target.id, { excludeFromMl: true })).resolves.toMatchObject({ excludeFromMl: true });

    for (const table of ['asset_ocr', 'ocr_search', 'smart_search'] as const) {
      const rows = await database
        .selectFrom(table)
        .select('assetId')
        .where('assetId', 'in', [excluded.asset.id, unaffected.asset.id])
        .execute();
      expect(rows).toEqual([{ assetId: unaffected.asset.id }]);
    }
    expect(await database.selectFrom('asset_face').select('id').where('ownerId', '=', target.id).execute()).toEqual([
      { id: manualFace.id },
    ]);
    expect(
      await database
        .selectFrom('face_search')
        .select('faceId')
        .where('faceId', 'in', [manualFace.id, excluded.assetFace.id, unaffected.assetFace.id])
        .execute(),
    ).toEqual([{ faceId: unaffected.assetFace.id }]);
    expect(
      await database
        .selectFrom('asset')
        .select(['duplicateId', 'originalPath'])
        .where('id', '=', excluded.asset.id)
        .executeTakeFirst(),
    ).toEqual({
      duplicateId: null,
      originalPath: excluded.asset.originalPath,
    });
    expect(
      await database.selectFrom('asset').select('duplicateId').where('id', '=', unaffected.asset.id).executeTakeFirst(),
    ).toEqual({
      duplicateId: unaffected.asset.duplicateId,
    });
    expect(
      await database
        .selectFrom('asset_job_status')
        .selectAll()
        .where('assetId', '=', excluded.asset.id)
        .executeTakeFirst(),
    ).toMatchObject({
      ocrAt: null,
      facesRecognizedAt: null,
      duplicatesDetectedAt: null,
      metadataExtractedAt: date,
    });
    expect(ctx.getMock(JobRepository).queue).toHaveBeenCalledWith({
      name: JobName.FileDelete,
      data: { files: [excluded.person.thumbnailPath] },
    });
  });
});
