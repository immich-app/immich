import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "asset_upload" (
  "id" uuid NOT NULL,
  "ownerId" uuid NOT NULL,
  "sharedLinkId" uuid,
  "checksum" bytea NOT NULL,
  "path" character varying NOT NULL,
  "sidecarPath" character varying,
  "size" bigint NOT NULL,
  "originalFileName" character varying NOT NULL,
  "fileCreatedAt" timestamp with time zone NOT NULL,
  "fileModifiedAt" timestamp with time zone NOT NULL,
  "isFavorite" boolean NOT NULL DEFAULT false,
  "visibility" asset_visibility_enum NOT NULL DEFAULT 'timeline',
  "livePhotoVideoId" uuid,
  "iCloudId" character varying,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "asset_upload_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "asset_upload_sharedLinkId_fkey" FOREIGN KEY ("sharedLinkId") REFERENCES "shared_link" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT "asset_upload_pkey" PRIMARY KEY ("id")
);`.execute(db);
  await sql`CREATE INDEX "asset_upload_sharedLinkId_idx" ON "asset_upload" ("sharedLinkId");`.execute(db);
  await sql`CREATE UNIQUE INDEX "asset_upload_ownerId_checksum_idx" ON "asset_upload" ("ownerId", "checksum");`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE "asset_upload";`.execute(db);
}
