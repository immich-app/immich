/** @typedef {{id: string, index: number, total: number, data: string}} PhotoChunk */
/** @typedef {{total: number, chunks: Map<number, Uint8Array>}} Upload */

const MAX_CHUNKS = 512;
const MAX_CHUNK_LENGTH = 64 * 1024;

/** @param {string} data */
const decode = (data) => Uint8Array.from(atob(data), (character) => character.codePointAt(0) ?? 0);

export class LocalPhotoStore {
  constructor(limit = 5) {
    this.limit = limit;
    /** @type {Map<string, string>} */
    this.urls = new Map();
    /** @type {Map<string, Upload>} */
    this.uploads = new Map();
  }

  /** @param {string} id */
  get(id) {
    const url = this.urls.get(id);
    if (url) {
      this.urls.delete(id);
      this.urls.set(id, url);
    }
    return url;
  }

  /** @param {PhotoChunk} chunk */
  add({ id, index, total, data }) {
    const isValid =
      typeof id === 'string' &&
      typeof data === 'string' &&
      data.length <= MAX_CHUNK_LENGTH &&
      Number.isSafeInteger(total) &&
      total > 0 &&
      total <= MAX_CHUNKS &&
      Number.isSafeInteger(index) &&
      index >= 0 &&
      index < total;
    if (!isValid) {
      return;
    }

    let upload = this.uploads.get(id);
    if (index === 0 || upload?.total !== total) {
      upload = { total, chunks: new Map() };
      this.uploads.delete(id);
      this.uploads.set(id, upload);
      this.trim(this.uploads);
    }
    try {
      upload.chunks.set(index, decode(data));
    } catch {
      this.uploads.delete(id);
      return;
    }
    if (upload.chunks.size === total) {
      this.uploads.delete(id);
      const chunks = [...upload.chunks].sort(([first], [second]) => first - second).map(([, chunk]) => chunk);
      this.store(id, new Blob(/** @type {BlobPart[]} */ (chunks), { type: 'image/jpeg' }));
    }
  }

  /** @param {string} id @param {Blob} blob */
  store(id, blob) {
    const previous = this.urls.get(id);
    if (previous) {
      URL.revokeObjectURL(previous);
      this.urls.delete(id);
    }
    this.urls.set(id, URL.createObjectURL(blob));
    for (const url of this.trim(this.urls)) {
      URL.revokeObjectURL(url);
    }
  }

  /** @template T @param {Map<string, T>} entries @returns {T[]} */
  trim(entries) {
    const removed = [];
    for (const [id, entry] of entries) {
      if (entries.size <= this.limit) {
        break;
      }
      entries.delete(id);
      removed.push(entry);
    }
    return removed;
  }
}
