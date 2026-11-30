import { Column, ForeignKeyColumn, Table, Unique } from '@immich/sql-tools';
import { AlbumTable } from 'src/schema/tables/album.table.js';
import { LibraryTable } from 'src/schema/tables/library.table.js';

@Table('library_folder_album')
@Unique({ columns: ['libraryId', 'folderPath'] })
export class LibraryFolderAlbumTable {
  @ForeignKeyColumn(() => AlbumTable, { onDelete: 'CASCADE', onUpdate: 'CASCADE', nullable: false, primary: true })
  albumId!: string;

  @ForeignKeyColumn(() => LibraryTable, { onDelete: 'CASCADE', onUpdate: 'CASCADE', nullable: false })
  libraryId!: string;

  @Column()
  folderPath!: string;
}
