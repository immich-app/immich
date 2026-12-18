import { ApiError, uploadRequest } from '#lib/utils.ts';
import { getBaseUrl, type AssetMediaResponseDto, type AssetVisibility } from '@immich/sdk';

export const MAX_REQUEST_SIZE = 90 * 1024 * 1024;
const MAX_FAILURES = 6;

type ResumableUpload = {
  file: File;
  checksum: string;
  visibility?: AssetVisibility;
  queryParams: string;
  onProgress: (loaded: number, total: number) => void;
};

const toStructuredString = (value: string) => {
  if (/^[ -~]*$/.test(value)) {
    return `"${value.replaceAll('\\', '\\\\').replaceAll('"', String.raw`\"`)}"`;
  }

  const bytes = [...new TextEncoder().encode(value)];
  return `%"${bytes.map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join('')}"`;
};

const hexToBase64 = (hex: string) =>
  btoa(String.fromCodePoint(...hex.match(/../g)!.map((byte) => Number.parseInt(byte, 16))));

export const uploadResumable = async ({
  file,
  checksum,
  visibility,
  queryParams,
  onProgress,
}: ResumableUpload): Promise<AssetMediaResponseDto | undefined> => {
  const uploadsUrl = `${getBaseUrl()}/uploads`;
  const query = queryParams ? `?${queryParams}` : '';

  const options = await fetch(uploadsUrl, { method: 'OPTIONS' });
  const limits = options.headers.get('upload-limit');
  if (!options.ok || !limits) {
    return;
  }

  const maxAppendSize = Number(/max-append-size=(\d+)/.exec(limits)?.[1] ?? MAX_REQUEST_SIZE);
  const chunkSize = Math.min(maxAppendSize, MAX_REQUEST_SIZE);

  const sendChunk = (method: 'POST' | 'PATCH', url: string, offset: number, headers: Record<string, string>) => {
    const end = Math.min(offset + chunkSize, file.size);
    return uploadRequest<AssetMediaResponseDto>({
      method,
      url: url + query,
      data: file.slice(offset, end),
      headers: { 'upload-complete': end === file.size ? '?1' : '?0', ...headers },
      onUploadProgress: (event) => onProgress(offset + event.loaded, file.size),
    });
  };

  const lastModified = new Date(file.lastModified).toISOString();
  const assetData = [
    `original-file-name=${toStructuredString(file.name)}`,
    `file-created-at="${lastModified}"`,
    `file-modified-at="${lastModified}"`,
    ...(visibility ? [`visibility=${visibility}`] : []),
  ].join(', ');

  let started: Awaited<ReturnType<typeof sendChunk>> | undefined;
  for (let attempt = 0; attempt < 2 && !started; attempt++) {
    try {
      started = await sendChunk('POST', uploadsUrl, 0, {
        'content-type': 'application/octet-stream',
        'upload-length': String(file.size),
        'upload-draft-interop-version': '11',
        'repr-digest': `sha=:${hexToBase64(checksum)}:`,
        'x-immich-asset-data': assetData,
      });
    } catch (error) {
      if (error instanceof ApiError && error.statusCode < 500) {
        throw error;
      }
    }
  }

  if (started?.status === 200) {
    return started.data;
  }

  const id = started?.location?.split('/').at(-1);
  if (!id) {
    return;
  }

  const uploadUrl = `${uploadsUrl}/${id}`;
  let offset = chunkSize;
  let failures = 0;
  for (;;) {
    try {
      const { status, data } = await sendChunk('PATCH', uploadUrl, offset, {
        'content-type': 'application/partial-upload',
        'upload-offset': String(offset),
      });
      if (status === 200) {
        return data;
      }
      offset += chunkSize;
      failures = 0;
    } catch (error) {
      if (++failures >= MAX_FAILURES) {
        throw error;
      }

      await new Promise((resolve) => setTimeout(resolve, 2000 * failures));
      const state = await fetch(uploadUrl + query, { method: 'HEAD' }).catch(() => {});
      if (!state || state.status >= 500) {
        continue;
      }
      if (!state.ok) {
        throw error;
      }
      offset = Number(state.headers.get('upload-offset'));
    }
  }
};
