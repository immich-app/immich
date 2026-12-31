import { Injectable } from '@nestjs/common';
import { Insertable, Kysely, sql, type Updateable } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { DummyValue, GenerateSql } from 'src/decorators.js';
import { AssetFileType, AssetMetadataKey, AssetType, AssetVisibility, ChecksumAlgorithm } from 'src/enum.js';
import { DB } from 'src/schema/index.js';
import { AssetUploadTable } from 'src/schema/tables/asset-upload.table.js';

@Injectable()
export class AssetUploadRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  create(upload: Insertable<AssetUploadTable>) {
    return this.db
      .with('upload', (qb) =>
        qb
          .insertInto('asset_upload')
          .values(upload)
          .onConflict((oc) => oc.doNothing())
          .returning(['id', 'ownerId', 'size']),
      )
      .updateTable('user')
      .from('upload')
      .set({ quotaUsageInBytes: sql`"quotaUsageInBytes" + "upload"."size"` })
      .whereRef('user.id', '=', 'upload.ownerId')
      .returning('upload.id')
      .executeTakeFirst();
  }

  @GenerateSql({ params: [DummyValue.UUID, { sidecarPath: DummyValue.STRING }] })
  async update(id: string, upload: Updateable<AssetUploadTable>): Promise<void> {
    await this.db.updateTable('asset_upload').set(upload).where('id', '=', id).execute();
  }

  @GenerateSql({ params: [DummyValue.UUID, DummyValue.BUFFER, DummyValue.UUID] })
  getByChecksum(ownerId: string, checksum: Buffer, sharedLinkId?: string) {
    return this.db
      .selectFrom('asset_upload')
      .select(['id', 'path', 'createdAt'])
      .where('ownerId', '=', ownerId)
      .where('checksum', '=', checksum)
      .$if(!!sharedLinkId, (qb) => qb.where('sharedLinkId', '=', sharedLinkId!))
      .executeTakeFirst();
  }

  @GenerateSql({ params: [DummyValue.UUID, DummyValue.UUID, DummyValue.UUID] })
  get(id: string, ownerId: string, sharedLinkId?: string) {
    return this.db
      .selectFrom('asset')
      .select(['originalPath as path', sql<number | null>`null`.as('size'), 'checksum', 'fileModifiedAt', 'createdAt'])
      .where('id', '=', id)
      .where('ownerId', '=', ownerId)
      .unionAll(
        this.db
          .selectFrom('asset_upload')
          .select(['path', 'size', 'checksum', 'fileModifiedAt', 'createdAt'])
          .where('id', '=', id)
          .where('ownerId', '=', ownerId)
          .$if(!!sharedLinkId, (qb) => qb.where('sharedLinkId', '=', sharedLinkId!)),
      )
      .executeTakeFirst();
  }

  @GenerateSql({
    params: [DummyValue.UUID, AssetType.Image, { albumId: DummyValue.UUID, id: DummyValue.UUID }],
  })
  complete(id: string, type: AssetType, sharedLink?: { albumId?: string | null; id: string }) {
    let query = this.db
      .with('pending', (qb) =>
        qb
          .selectFrom('asset_upload')
          .leftJoin('asset', (join) =>
            join
              .onRef('asset.ownerId', '=', 'asset_upload.ownerId')
              .onRef('asset.checksum', '=', 'asset_upload.checksum')
              .on('asset.libraryId', 'is', null),
          )
          .select('asset.id as duplicateId')
          .where('asset_upload.id', '=', id),
      )
      .with('upload', (qb) =>
        qb
          .deleteFrom('asset_upload')
          .using('pending')
          .where('asset_upload.id', '=', id)
          .where('pending.duplicateId', 'is', null)
          .returningAll('asset_upload'),
      )
      .with('new_asset', (qb) =>
        qb
          .insertInto('asset')
          .columns([
            'id',
            'ownerId',
            'checksum',
            'checksumAlgorithm',
            'originalPath',
            'originalFileName',
            'type',
            'fileCreatedAt',
            'fileModifiedAt',
            'localDateTime',
            'isFavorite',
            'visibility',
            'livePhotoVideoId',
          ])
          .expression((eb) =>
            eb
              .selectFrom('upload')
              .select((eb) => [
                'upload.id',
                'upload.ownerId',
                'upload.checksum',
                sql.lit(ChecksumAlgorithm.sha1File).as('checksumAlgorithm'),
                'upload.path',
                'upload.originalFileName',
                sql.lit(type).as('type'),
                'upload.fileCreatedAt',
                'upload.fileModifiedAt',
                'upload.fileCreatedAt as localDateTime',
                'upload.isFavorite',
                'upload.visibility',
                eb
                  .selectFrom('asset')
                  .select('asset.id')
                  .whereRef('asset.id', '=', 'upload.livePhotoVideoId')
                  .whereRef('asset.ownerId', '=', 'upload.ownerId')
                  .where('asset.type', '=', sql.lit(AssetType.Video))
                  .as('livePhotoVideoId'),
              ]),
          )
          .returning(['id', 'livePhotoVideoId']),
      )
      .with('exif', (qb) =>
        qb
          .insertInto('asset_exif')
          .columns(['assetId', 'fileSizeInByte'])
          .expression((eb) => eb.selectFrom('upload').select(['upload.id', 'upload.size'])),
      )
      .with('metadata', (qb) =>
        qb
          .insertInto('asset_metadata')
          .columns(['assetId', 'key', 'value'])
          .expression((eb) =>
            eb
              .selectFrom('upload')
              .select((eb) => [
                'upload.id',
                sql.lit(AssetMetadataKey.MobileApp).as('key'),
                eb.fn('jsonb_build_object', [sql.lit('iCloudId'), eb.ref('upload.iCloudId')]).as('value'),
              ])
              .where('upload.iCloudId', 'is not', null),
          ),
      )
      .with('sidecar', (qb) =>
        qb
          .insertInto('asset_file')
          .columns(['assetId', 'type', 'path'])
          .expression((eb) =>
            eb
              .selectFrom('upload')
              .select(['upload.id', sql.lit(AssetFileType.Sidecar).as('type'), 'upload.sidecarPath'])
              .where('upload.sidecarPath', 'is not', null),
          ),
      )
      .with('motion_asset', (qb) =>
        qb
          .updateTable('asset')
          .set({ visibility: AssetVisibility.Hidden })
          .where('asset.id', '=', (eb) => eb.selectFrom('new_asset').select('new_asset.livePhotoVideoId'))
          .where('asset.visibility', '=', sql.lit(AssetVisibility.Timeline))
          .returning('asset.id'),
      );

    if (sharedLink?.albumId) {
      query = query.with('album', (qb) =>
        qb
          .insertInto('album_asset')
          .columns(['albumId', 'assetId'])
          .expression((eb) => eb.selectFrom('new_asset').select([eb.val(sharedLink.albumId).as('albumId'), 'id'])),
      );
    } else if (sharedLink) {
      query = query.with('shared_link', (qb) =>
        qb
          .insertInto('shared_link_asset')
          .columns(['sharedLinkId', 'assetId'])
          .expression((eb) => eb.selectFrom('new_asset').select([eb.val(sharedLink.id).as('sharedLinkId'), 'id'])),
      );
    }

    return query
      .selectFrom('pending')
      .selectAll('pending')
      .select((eb) => eb.selectFrom('motion_asset').select('motion_asset.id').as('motionId'))
      .$if(!!sharedLink?.albumId, (qb) =>
        qb.select((eb) =>
          eb
            .fn<string[]>('array', [
              eb
                .selectFrom('album_user')
                .select('album_user.userId')
                .where('album_user.albumId', '=', sharedLink!.albumId!),
            ])
            .as('albumUserIds'),
        ),
      )
      .executeTakeFirstOrThrow();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  getSidecarPath(id: string) {
    return this.db.selectFrom('asset_upload').select('sidecarPath').where('id', '=', id).executeTakeFirst();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  async delete(id: string): Promise<void> {
    await this.db
      .with('upload', (qb) => qb.deleteFrom('asset_upload').where('id', '=', id).returning(['ownerId', 'size']))
      .updateTable('user')
      .from('upload')
      .set({ quotaUsageInBytes: sql`"quotaUsageInBytes" - "upload"."size"` })
      .whereRef('user.id', '=', 'upload.ownerId')
      .execute();
  }
}
