import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "library_folder_album" (
  "albumId" uuid NOT NULL,
  "libraryId" uuid NOT NULL,
  "folderPath" character varying NOT NULL,
  CONSTRAINT "library_folder_album_pkey" PRIMARY KEY ("albumId"),
  CONSTRAINT "library_folder_album_libraryId_folderPath_uq" UNIQUE ("libraryId", "folderPath"),
  CONSTRAINT "library_folder_album_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "album" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "library_folder_album_libraryId_fkey" FOREIGN KEY ("libraryId") REFERENCES "library" ("id") ON UPDATE CASCADE ON DELETE CASCADE
);`.execute(db);
  await sql`CREATE INDEX "library_folder_album_libraryId_idx" ON "library_folder_album" ("libraryId");`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE "library_folder_album";`.execute(db);
}
