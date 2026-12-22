import { constants } from 'node:fs';
import { open, readlink, realpath, type FileHandle } from 'node:fs/promises';
import { sep } from 'node:path';

export interface RestrictedPath {
  path: string;
  allowedFolders?: string[];
}

export interface OpenedPath extends AsyncDisposable {
  path: string;
}

export class PathNotAllowedError extends Error {
  constructor(path: string) {
    super(`${path} is outside of its allowed folders`);
  }
}

const resolveOpened = async (path: string, handle: FileHandle) => {
  const descriptorPath = `/proc/self/fd/${handle.fd}`;
  try {
    return { path: descriptorPath, realPath: await readlink(descriptorPath) };
  } catch {
    const realPath = await realpath(path);
    return { path: realPath, realPath };
  }
};

const isInside = (path: string, folder: string) =>
  path === folder || path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);

const isInsideAny = async (path: string, folders: string[]) => {
  for (const folder of folders) {
    const realFolder = await realpath(folder).catch(() => null);
    if (realFolder && isInside(path, realFolder)) {
      return true;
    }
  }

  return false;
};

export const isAllowedFolder = async (folder: string, allowedFolders: string[]) =>
  isInsideAny(await realpath(folder), allowedFolders);

export const openRestrictedPath = async ({ path, allowedFolders }: RestrictedPath): Promise<OpenedPath> => {
  if (!allowedFolders) {
    return { path, [Symbol.asyncDispose]: () => Promise.resolve() };
  }

  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const opened = await resolveOpened(path, handle);
    if (!(await isInsideAny(opened.realPath, allowedFolders))) {
      throw new PathNotAllowedError(path);
    }

    return { path: opened.path, [Symbol.asyncDispose]: () => handle.close() };
  } catch (error) {
    await handle.close();
    throw error;
  }
};
