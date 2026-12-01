import { R_OK, W_OK } from 'node:constants';
import { isAbsolute } from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import type { StorageRepository } from 'src/repositories/storage.repository.js';

export interface ValidateAbsoluteDirOptions {
  path: string;
  storageRepository: Pick<StorageRepository, 'stat' | 'checkFileExists'>;
  requireWrite: boolean;
  requireRead?: boolean;
}

export interface ValidateAbsoluteDirResult {
  isValid: boolean;
  message?: string;
}

/**
 * Shared path validation used for external library import paths and per-user
 * upload roots: the path must be absolute, outside of the Immich media
 * location, and an existing directory (optionally readable/writable).
 */
export async function validateAbsoluteDir({
  path,
  storageRepository,
  requireWrite,
  requireRead = false,
}: ValidateAbsoluteDirOptions): Promise<ValidateAbsoluteDirResult> {
  if (!isAbsolute(path)) {
    return { isValid: false, message: 'Import path must be absolute' };
  }

  if (StorageCore.isImmichPath(path)) {
    return { isValid: false, message: 'Path must be outside the Immich media location' };
  }

  try {
    const stat = await storageRepository.stat(path);
    if (!stat.isDirectory()) {
      return { isValid: false, message: 'Not a directory' };
    }
  } catch (error: any) {
    if (error?.code === 'ENOENT') {
      return { isValid: false, message: 'Path does not exist' };
    }
    return { isValid: false, message: String(error) };
  }

  if (requireRead) {
    const isReadable = await storageRepository.checkFileExists(path, R_OK);
    if (!isReadable) {
      return { isValid: false, message: 'Lacking read permission for folder' };
    }
  }

  if (requireWrite) {
    const isWritable = await storageRepository.checkFileExists(path, W_OK);
    if (!isWritable) {
      return { isValid: false, message: 'Lacking write permission for folder' };
    }
  }

  return { isValid: true };
}
