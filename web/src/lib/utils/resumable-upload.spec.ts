import { ApiError, uploadRequest } from '#lib/utils.ts';
import { AssetVisibility } from '@immich/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadResumable } from './resumable-upload';

vi.mock('#lib/utils.ts', { spy: true });

const created = { id: 'upload-1', status: 'created' };
const started = { status: 201, data: null, location: '/api/uploads/upload-1' };

describe('uploadResumable', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const onProgress = vi.fn();
  const file = new File(['0123456789'], 'ñandú "1".mp4', { lastModified: 0 });
  const upload = () =>
    uploadResumable({
      file,
      checksum: '00ff'.padEnd(40, '0'),
      visibility: AssetVisibility.Locked,
      queryParams: 'key=shared',
      onProgress,
    });
  const requests = () =>
    vi.mocked(uploadRequest).mock.calls.map(([{ method, url, headers, data }]) => ({
      method,
      url,
      offset: headers?.['upload-offset'],
      complete: headers?.['upload-complete'],
      size: (data as Blob).size,
    }));
  const patch = (offset: string, complete: string, size: number) => ({
    method: 'PATCH',
    url: '/api/uploads/upload-1?key=shared',
    offset,
    complete,
    size,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(uploadRequest).mockReset();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(
      new Response(null, { headers: { 'upload-limit': 'min-size=1, max-append-size=4' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('splits the file into requests no larger than the limit', async () => {
    vi.mocked(uploadRequest)
      .mockResolvedValueOnce(started)
      .mockResolvedValueOnce({ status: 204, data: null })
      .mockResolvedValueOnce({ status: 200, data: created });

    await expect(upload()).resolves.toEqual(created);

    expect(requests()).toEqual([
      { method: 'POST', url: '/api/uploads?key=shared', offset: undefined, complete: '?0', size: 4 },
      patch('4', '?0', 4),
      patch('8', '?1', 2),
    ]);
    const { headers, onUploadProgress } = vi.mocked(uploadRequest).mock.calls[0][0];
    expect(headers).toMatchObject({ 'upload-length': '10', 'repr-digest': `sha=:AP8${'A'.repeat(24)}=:` });
    expect(headers?.['x-immich-asset-data']).toBe(
      'original-file-name=%"%c3%b1%61%6e%64%c3%ba%20%22%31%22%2e%6d%70%34", ' +
        'file-created-at="1970-01-01T00:00:00.000Z", file-modified-at="1970-01-01T00:00:00.000Z", visibility=locked',
    );
    onUploadProgress?.(new ProgressEvent('progress', { loaded: 3 }) as ProgressEvent<XMLHttpRequestEventTarget>);
    expect(onProgress).toHaveBeenLastCalledWith(3, 10);
  });

  it('continues from the offset of the server after an outage', async () => {
    vi.mocked(uploadRequest)
      .mockResolvedValueOnce(started)
      .mockRejectedValueOnce(new ProgressEvent('error'))
      .mockRejectedValueOnce(new ProgressEvent('error'))
      .mockResolvedValueOnce({ status: 200, data: created });
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: { 'upload-offset': '8' } }));

    const result = upload();
    await vi.runAllTimersAsync();

    await expect(result).resolves.toEqual(created);
    expect(requests().slice(1)).toEqual([patch('4', '?0', 4), patch('4', '?0', 4), patch('8', '?1', 2)]);
  });

  it('fails when the server discarded the upload', async () => {
    const error = new ApiError('Bad Request', 400, '');
    vi.mocked(uploadRequest).mockResolvedValueOnce(started).mockRejectedValueOnce(error);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));

    const result = expect(upload()).rejects.toBe(error);
    await vi.runAllTimersAsync();
    await result;
  });

  it('leaves the file to a regular upload when the server has no resumable uploads', async () => {
    fetchMock.mockReset().mockResolvedValueOnce(new Response(null, { status: 404 }));

    await expect(upload()).resolves.toBeUndefined();
    expect(uploadRequest).not.toHaveBeenCalled();
  });

  it('leaves the file to a regular upload when a proxy breaks the first request', async () => {
    vi.mocked(uploadRequest).mockRejectedValue(new ApiError('Bad Gateway', 502, ''));

    await expect(upload()).resolves.toBeUndefined();
    expect(uploadRequest).toHaveBeenCalledTimes(2);
  });

  it('reports a rejected first request', async () => {
    const error = new ApiError('Quota has been exceeded!', 400, '');
    vi.mocked(uploadRequest).mockRejectedValue(error);

    await expect(upload()).rejects.toBe(error);
    expect(uploadRequest).toHaveBeenCalledTimes(1);
  });
});
