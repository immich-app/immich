import {
  Column,
  CreateDateColumn,
  ForeignKeyColumn,
  Table,
  Timestamp,
  UpdateDateColumn,
  type Generated,
} from '@immich/sql-tools';
import { UpdateIdColumn, UpdatedAtTrigger } from 'src/decorators.js';
import { AlbumTable } from 'src/schema/tables/album.table.js';

@Table('smart_album_rule')
@UpdatedAtTrigger('smart_album_rule_updatedAt')
export class SmartAlbumRuleTable {
  @ForeignKeyColumn(() => AlbumTable, { primary: true, onUpdate: 'CASCADE', onDelete: 'CASCADE' })
  albumId!: string;

  @Column({ type: 'timestamp with time zone', nullable: true })
  startDate!: Timestamp | null;

  @Column({ type: 'timestamp with time zone', nullable: true })
  endDate!: Timestamp | null;

  @Column({ array: true, type: 'uuid' })
  ownerIds!: string[];

  @CreateDateColumn()
  createdAt!: Generated<Timestamp>;

  @UpdateDateColumn()
  updatedAt!: Generated<Timestamp>;

  @UpdateIdColumn()
  updateId!: Generated<string>;
}
