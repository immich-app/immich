import { Column, ForeignKeyColumn, PrimaryColumn, Table } from '@immich/sql-tools';
import type { OCR } from 'src/repositories/machine-learning.repository.js';
import { AssetTable } from 'src/schema/tables/asset.table.js';

@Table('asset_ocr_model')
export class AssetOcrModelTable {
  @ForeignKeyColumn(() => AssetTable, { onDelete: 'CASCADE', onUpdate: 'CASCADE', primary: true, index: false })
  assetId!: string;

  @PrimaryColumn({ type: 'character varying' })
  modelName!: string;

  @Column({ type: 'character varying' })
  optionsHash!: string;

  @Column({ type: 'jsonb' })
  result!: OCR;
}
