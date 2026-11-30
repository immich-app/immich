import { constants } from 'node:fs';
import { basename, dirname, extname, join, normalize, posix, relative, sep } from 'node:path';
import sanitize from 'sanitize-filename';
import { LIBRARY_INBOX_FOLDER, LIBRARY_TRASH_FOLDER } from 'src/constants.js';

export const EXTERNAL_LIBRARY_NOT_WRITABLE =
  'External library is not writable. Mount the import path without :ro.';

export function normalizeLibraryPath(value: string): string {
  return normalize(value).replaceAll('\\', '/').replace(/\/+$/, '');
}

export function getParentDir(filePath: string): string {
  return normalizeLibraryPath(dirname(filePath));
}

export function findImportPath(filePath: string, importPaths: string[]): string | undefined {
  const normalizedFile = normalizeLibraryPath(filePath);
  const matches = importPaths
    .map((importPath) => normalizeLibraryPath(importPath))
    .filter((importPath) => normalizedFile === importPath || normalizedFile.startsWith(`${importPath}/`))
    .sort((a, b) => b.length - a.length);
  return matches[0];
}

/** Immediate parent directory of a file, if it is strictly inside an import path (not the import root). */
export function getLeafFolder(filePath: string, importPaths: string[]): string | undefined {
  const importPath = findImportPath(filePath, importPaths);
  if (!importPath) {
    return;
  }
  const parent = getParentDir(filePath);
  if (parent === importPath) {
    return;
  }
  return parent;
}

export function getInboxPath(importPaths: string[]): string | undefined {
  const root = importPaths[0];
  if (!root) {
    return;
  }
  return join(normalizeLibraryPath(root), LIBRARY_INBOX_FOLDER).replaceAll('\\', '/');
}

export function getNewAlbumFolderPath(importPaths: string[], albumName: string): string | undefined {
  const root = importPaths[0];
  if (!root) {
    return;
  }
  return join(normalizeLibraryPath(root), sanitizeAlbumFolderName(albumName)).replaceAll('\\', '/');
}

export function sanitizeAlbumFolderName(albumName: string): string {
  const sanitized = sanitize(albumName).trim();
  return sanitized.length > 0 ? sanitized : 'Untitled Album';
}

export function albumDisplayName(folderPath: string, importPaths: string[], usedNames: Set<string>): string {
  const base = basename(normalizeLibraryPath(folderPath));
  if (!usedNames.has(base)) {
    return base;
  }
  const importPath = findImportPath(`${folderPath}/placeholder`, importPaths);
  if (importPath) {
    const relativePath = relative(importPath, folderPath).split(sep).join(posix.sep);
    if (relativePath && relativePath !== base) {
      return relativePath;
    }
  }
  return folderPath;
}

export function folderPathPrefix(folderPath: string): string {
  return `${normalizeLibraryPath(folderPath)}/`;
}

export function nextAvailableFolderPath(basePath: string, attempt: number): string {
  const normalized = normalizeLibraryPath(basePath);
  if (attempt <= 0) {
    return normalized;
  }
  return `${normalized}-${attempt + 1}`;
}

export function nextAvailableFileName(folderPath: string, originalFileName: string, attempt: number): string {
  if (attempt <= 0) {
    return join(folderPath, originalFileName).replaceAll('\\', '/');
  }
  const extension = extname(originalFileName);
  const name = basename(originalFileName, extension);
  return join(folderPath, `${name}-${attempt}${extension}`).replaceAll('\\', '/');
}

export function getLibraryTrashDir(importPath: string): string {
  return join(normalizeLibraryPath(importPath), LIBRARY_TRASH_FOLDER).replaceAll('\\', '/');
}

export function getLibraryTrashFilePath(importPath: string, assetId: string, originalFileName: string): string {
  return join(getLibraryTrashDir(importPath), `${assetId}${extname(originalFileName)}`).replaceAll('\\', '/');
}

export const LIBRARY_TRASH_EXCLUSION = `**/${LIBRARY_TRASH_FOLDER}/**`;

export function withLibraryTrashExclusion(patterns: string[]): string[] {
  return patterns.includes(LIBRARY_TRASH_EXCLUSION) ? patterns : [...patterns, LIBRARY_TRASH_EXCLUSION];
}

export const writeMode = constants.W_OK;
