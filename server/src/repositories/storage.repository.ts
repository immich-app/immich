import { Matcher, WalkOrderedBatch, openFile, walk, walkOrdered } from '@immich/walkrs';
import { Injectable } from '@nestjs/common';
import { ZipArchive } from 'archiver';
import { ChokidarOptions, watch as chokidarWatch } from 'chokidar';
import { randomUUID } from 'node:crypto';
import {
  Dirent,
  ReadOptionsWithBuffer,
  constants,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  rmSync,
  watch,
} from 'node:fs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, Readable, Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { CrawlOptionsDto, MatchOptionsDto, WalkOptionsDto } from 'src/dtos/library.dto.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { mimeTypes } from 'src/utils/mime-types.js';

export interface WatchEvents {
  onReady(): void;
  onAdd(path: string): void;
  onChange(path: string): void;
  onUnlink(path: string): void;
  onError(error: Error): void;
}

export type WatchOptions = Omit<ChokidarOptions, 'ignored'> & { ignored?: string[] };

export type WalkedFiles = Pick<WalkOrderedBatch, 'files' | 'modified'>;

export interface ImmichReadStream {
  stream: Readable;
  type?: string;
  disposition?: string | string[];
  length?: number;
}

export interface ImmichZipStream extends ImmichReadStream {
  addFile: (input: string | OpenFile, filename: string) => void;
  finalize: () => Promise<void>;
}

export type OpenedFile = { path: string } & Disposable;

export type OpenFile = () => Promise<OpenedFile>;

export interface DiskUsage {
  available: number;
  free: number;
  total: number;
}

const isConfined = (root?: string): root is string => !!root && process.platform === 'linux';

const getDescriptorPath = (descriptor: number) => `/proc/${process.pid}/fd/${descriptor}`;

@Injectable()
export class StorageRepository {
  constructor(private logger: LoggingRepository) {
    this.logger.setContext(StorageRepository.name);
  }

  realpath(filepath: string) {
    return fs.realpath(filepath);
  }

  readdir(folder: string): Promise<string[]> {
    return fs.readdir(folder);
  }

  readdirWithTypes(folder: string): Promise<Dirent[]> {
    return fs.readdir(folder, { withFileTypes: true });
  }

  async copyFile(source: string, target: string, root?: string) {
    if (!isConfined(root)) {
      return fs.copyFile(source, target);
    }

    using opened = await this.openParent(target, root);
    const temporary = path.join(path.dirname(opened.path), `.immich-${randomUUID()}.tmp`);
    try {
      await this.copyToNewFile(source, temporary, opened.path);
      await fs.rename(temporary, opened.path);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
  }

  private async copyToNewFile(source: string, target: string, replaced: string) {
    await using file = await fs.open(target, 'wx');
    await file.writeFile(createReadStream(source));
    const stats = await fs.lstat(replaced).catch(() => null);
    if (!stats?.isFile()) {
      return;
    }

    await file.chown(stats.uid, stats.gid).catch(() => {});
    await file.chmod(stats.mode & 0o777).catch(() => {});
  }

  stat(filepath: string) {
    return fs.stat(filepath);
  }

  createFile(filepath: string, buffer: Buffer) {
    return fs.writeFile(filepath, buffer, { flag: 'wx' });
  }

  createWriteStream(
    filepath: string,
    { flags = 'wx', flush = true }: { flags?: 'wx' | 'w' | 'a'; flush?: boolean } = {},
  ): Writable {
    return createWriteStream(filepath, { flags, flush, highWaterMark: 1024 * 1024 });
  }

  createOrOverwriteFile(filepath: string, buffer: Buffer) {
    return fs.writeFile(filepath, buffer, { flag: 'w' });
  }

  overwriteFile(filepath: string, buffer: Buffer) {
    return fs.writeFile(filepath, buffer, { flag: 'r+' });
  }

  rename(source: string, target: string) {
    return fs.rename(source, target);
  }

  utimes(filepath: string, atime: Date, mtime: Date) {
    return fs.utimes(filepath, atime, mtime);
  }

  createZipStream(): ImmichZipStream {
    const archive = new ZipArchive({ store: true });

    const unopened: { open: OpenFile; filename: string }[] = [];

    const addFile = (input: string | OpenFile, filename: string) => {
      if (typeof input === 'string') {
        archive.file(input, { name: filename, mode: 0o644 });
      } else {
        unopened.push({ open: input, filename });
      }
    };

    const finalize = async () => {
      for (const { open, filename } of unopened) {
        if (archive.destroyed) {
          return;
        }

        try {
          await this.archiveOpenedFile(archive, open, filename);
        } catch (error) {
          this.logger.warn(`Unable to add ${filename} to archive: ${error}`);
        }
      }

      await archive.finalize();
    };

    return { stream: archive, addFile, finalize };
  }

  private async archiveOpenedFile(archive: ZipArchive, open: OpenFile, filename: string) {
    using opened = await open();
    const stats = await fs.stat(opened.path);
    const stream = createReadStream(opened.path);
    const onClose = () => stream.destroy();
    archive.once('close', onClose);
    try {
      archive.append(stream, { name: filename, mode: 0o644, stats });
      await finished(stream);
    } catch (error) {
      archive.destroy(error as Error);
      throw error;
    } finally {
      archive.off('close', onClose);
    }
  }

  createGzip(): PassThrough {
    return createGzip();
  }

  createGunzip(): PassThrough {
    return createGunzip();
  }

  createPlainReadStream(filepath: string): Readable {
    return createReadStream(filepath);
  }

  async createReadStream(filepath: string, mimeType?: string | null): Promise<ImmichReadStream> {
    const { size } = await fs.stat(filepath);
    await fs.access(filepath, constants.R_OK);
    return {
      stream: createReadStream(filepath),
      length: size,
      type: mimeType || undefined,
    };
  }

  async readFile(filepath: string, options?: ReadOptionsWithBuffer<Buffer>): Promise<Buffer> {
    // read a slice
    if (options) {
      const file = await fs.open(filepath);
      try {
        const { buffer } = await file.read(options);
        return buffer as Buffer;
      } finally {
        await file.close();
      }
    }

    // read everything
    return fs.readFile(filepath);
  }

  async readJsonFile<T>(filepath: string): Promise<T> {
    const file = await fs.readFile(filepath, 'utf8');
    return JSON.parse(file) as T;
  }

  async checkFileExists(filepath: string, mode = constants.F_OK): Promise<boolean> {
    try {
      await fs.access(filepath, mode);
      return true;
    } catch {
      return false;
    }
  }

  async open(file: string, root?: string): Promise<OpenedFile> {
    if (!isConfined(root)) {
      return { path: file, [Symbol.dispose]: () => {} };
    }

    using resources = new DisposableStack();
    const opened = await openFile({ root, path: file });
    resources.defer(() => opened.close());
    const link = path.join(tmpdir(), `immich-${randomUUID()}${path.extname(file)}`);
    resources.defer(() => rmSync(link, { force: true }));
    await fs.symlink(getDescriptorPath(opened.fd), link);

    const moved = resources.move();
    return { path: link, [Symbol.dispose]: () => moved.dispose() };
  }

  private async openParent(file: string, root?: string): Promise<OpenedFile> {
    if (!isConfined(root)) {
      return { path: file, [Symbol.dispose]: () => {} };
    }

    const folder = await openFile({ root, path: path.dirname(file), directory: true });
    return {
      path: path.join(getDescriptorPath(folder.fd), path.basename(file)),
      [Symbol.dispose]: () => folder.close(),
    };
  }

  async edit(file: string, edit: (path: string) => Promise<void>, root?: string) {
    if (!isConfined(root)) {
      return edit(file);
    }

    const temporaryFolder = await fs.mkdtemp(path.join(tmpdir(), 'immich-'));
    const copy = path.join(temporaryFolder, path.basename(file));
    try {
      await this.copyExisting(file, copy, root);
      await edit(copy);
      await this.copyFile(copy, file, root);
    } finally {
      await fs.rm(temporaryFolder, { recursive: true, force: true });
    }
  }

  private async copyExisting(file: string, target: string, root: string) {
    try {
      using opened = await this.open(file, root);
      await fs.copyFile(opened.path, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw error;
      }
    }
  }

  async unlink(file: string, root?: string) {
    try {
      using opened = await this.openParent(file, root);
      await fs.unlink(opened.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        this.logger.warn(`File ${file} does not exist.`);
      } else {
        throw error;
      }
    }
  }

  async unlinkDir(folder: string, options: { recursive?: boolean; force?: boolean }) {
    await fs.rm(folder, { ...options, maxRetries: 5, retryDelay: 100 });
  }

  async removeEmptyDirs(directory: string, self: boolean = false) {
    // lstat does not follow symlinks (in contrast to stat)
    const stats = await fs.lstat(directory);
    if (!stats.isDirectory()) {
      return;
    }

    const files = await fs.readdir(directory);
    await Promise.all(files.map((file) => this.removeEmptyDirs(path.join(directory, file), true)));

    if (!self) {
      return;
    }

    const updated = await fs.readdir(directory);
    if (updated.length === 0) {
      try {
        await fs.rmdir(directory);
      } catch (error: Error | any) {
        if (error.code !== 'ENOTEMPTY') {
          this.logger.warn(`Attempted to remove directory, but failed: ${error}`);
        }
      }
    }
  }

  mkdirSync(filepath: string): void {
    mkdirSync(filepath, { recursive: true });
  }

  existsSync(filepath: string) {
    return existsSync(filepath);
  }

  async checkDiskUsage(folder: string): Promise<DiskUsage> {
    const stats = await fs.statfs(folder);
    return {
      available: stats.bavail * stats.frsize,
      free: stats.bfree * stats.frsize,
      total: stats.blocks * stats.frsize,
    };
  }

  async *walk(walkOptions: WalkOptionsDto): AsyncGenerator<string[]> {
    const { pathsToCrawl, exclusionPatterns, includeHidden, take } = walkOptions;
    if (pathsToCrawl.length === 0) {
      return;
    }

    const batches = walk({
      paths: pathsToCrawl,
      exclusionPatterns,
      includeHidden,
      extensions: mimeTypes.getSupportedFileExtensions(),
    });

    const isOverlapping = this.asOverlapMatcher(pathsToCrawl);
    const overlappingPaths = new Set<string>();

    let batch: string[] = [];
    for await (const { files, errors } of batches) {
      for (const error of errors) {
        this.logger.warn(`Unable to walk: ${error.message}`);
      }

      for (const file of files) {
        if (isOverlapping(file)) {
          if (overlappingPaths.has(file)) {
            continue;
          }

          overlappingPaths.add(file);
        }

        batch.push(file);
        if (batch.length !== take) {
          continue;
        }

        yield batch;
        batch = [];
      }
    }

    if (batch.length > 0) {
      yield batch;
    }
  }

  async *walkOrdered({ pathsToCrawl, exclusionPatterns, includeHidden }: CrawlOptionsDto): AsyncGenerator<WalkedFiles> {
    for await (const { files, modified, errors } of walkOrdered({
      paths: pathsToCrawl,
      exclusionPatterns,
      includeHidden,
      extensions: mimeTypes.getSupportedFileExtensions(),
    })) {
      for (const { path, message } of errors) {
        this.logger.warn(path ? `Unable to walk ${path}: ${message}` : `Unable to walk: ${message}`);
      }

      if (files.length > 0) {
        yield { files, modified };
      }
    }
  }

  createMatcher({ pathsToCrawl, exclusionPatterns, includeHidden, extensions }: MatchOptionsDto): Matcher {
    return new Matcher({
      paths: pathsToCrawl.filter((pathToCrawl) => path.isAbsolute(pathToCrawl)),
      exclusionPatterns,
      includeHidden,
      extensions,
    });
  }

  watch(paths: string[], options: WatchOptions, events: Partial<WatchEvents>) {
    const roots = paths.map((root) => path.resolve(root));
    const matcher = this.createMatcher({
      pathsToCrawl: roots,
      exclusionPatterns: options.ignored,
      includeHidden: true,
    });

    const watcher = chokidarWatch(roots, {
      ...options,
      followSymlinks: false,
      // Chokidar still emits events for symlinks when followSymlinks is false.
      ignored: (path, stats) => !!stats?.isSymbolicLink() || !matcher.includes(path),
    });

    watcher.on('ready', () => events.onReady?.());
    watcher.on('add', (path) => events.onAdd?.(path));
    watcher.on('change', (path) => events.onChange?.(path));
    watcher.on('unlink', (path) => events.onUnlink?.(path));
    watcher.on('error', (error) => events.onError?.(error as Error));

    return () => watcher.close();
  }

  watchDir = watch; // Native fs.watch without chokidar overhead

  private asOverlapMatcher(pathsToCrawl: string[]) {
    const folders = pathsToCrawl.map((pathToCrawl) => `${path.resolve(pathToCrawl)}${path.sep}`);
    const overlappingFolders = folders.filter((folder, index) =>
      folders.some((other, otherIndex) => index !== otherIndex && folder.startsWith(other)),
    );

    return (filePath: string) => overlappingFolders.some((folder) => filePath.startsWith(folder));
  }
}
