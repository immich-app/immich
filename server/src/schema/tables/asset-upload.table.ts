import {
  Column,
  CreateDateColumn,
  ForeignKeyColumn,
  Index,
  PrimaryColumn,
  Table,
  type Generated,
  type Timestamp,
} from '@immich/sql-tools';
import { AssetVisibility } from 'src/enum.js';
import { asset_visibility_enum } from 'src/schema/enums.js';
import { SharedLinkTable } from 'src/schema/tables/shared-link.table.js';
import { UserTable } from 'src/schema/tables/user.table.js';

@Table('asset_upload')
@Index({ columns: ['ownerId', 'checksum'], unique: true })
export class AssetUploadTable {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @ForeignKeyColumn(() => UserTable, { onDelete: 'CASCADE', onUpdate: 'CASCADE', index: false })
  ownerId!: string;

  @ForeignKeyColumn(() => SharedLinkTable, { nullable: true, onDelete: 'SET NULL', onUpdate: 'CASCADE' })
  sharedLinkId!: string | null;

  @Column({ type: 'uuid', nullable: true })
  livePhotoVideoId!: string | null;

  @Column({ type: 'bigint' })
  size!: number;

  @Column({ type: 'timestamp with time zone' })
  fileCreatedAt!: Timestamp;

  @Column({ type: 'timestamp with time zone' })
  fileModifiedAt!: Timestamp;

  @CreateDateColumn()
  createdAt!: Generated<Timestamp>;

  @Column({ enum: asset_visibility_enum, default: AssetVisibility.Timeline })
  visibility!: Generated<AssetVisibility>;

  @Column({ type: 'boolean', default: false })
  isFavorite!: Generated<boolean>;

  @Column({ type: 'bytea' })
  checksum!: Buffer;

  @Column()
  path!: string;

  @Column()
  originalFileName!: string;

  @Column({ nullable: true })
  sidecarPath!: string | null;

  @Column({ nullable: true })
  iCloudId!: string | null;
}
