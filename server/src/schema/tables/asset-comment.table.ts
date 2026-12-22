import type { Generated, Timestamp } from '@immich/sql-tools';

export interface AssetCommentTable {
  id: Generated<string>;
  assetId: string;
  userId: string;
  comment: string;
  createdAt: Generated<Timestamp>;
}
