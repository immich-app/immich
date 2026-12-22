import { describe, expect, it, vi } from 'vitest';
import { LocalPhotoStore } from '../../../../static/cast/local-photo-store.js';

const send = (store: LocalPhotoStore, id: string, parts: string[], order = parts.map((_, index) => index)) => {
  for (const index of order) {
    store.add({ id, index, total: parts.length, data: btoa(parts[index]) });
  }
};

const read = async (url: string | undefined) => {
  const response = await fetch(url!);
  return response.text();
};

describe('LocalPhotoStore', () => {
  it('reassembles chunks into a JPEG, regardless of interleaved uploads', async () => {
    const store = new LocalPhotoStore();
    store.add({ id: 'first', index: 0, total: 2, data: btoa('ab') });
    store.add({ id: 'second', index: 0, total: 2, data: btoa('xy') });
    expect(store.get('first')).toBeUndefined();
    store.add({ id: 'first', index: 1, total: 2, data: btoa('c') });
    store.add({ id: 'second', index: 1, total: 2, data: btoa('z') });

    expect(await read(store.get('first'))).toBe('abc');
    expect(await read(store.get('second'))).toBe('xyz');
    const response = await fetch(store.get('first')!);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
  });

  it('restarts an upload that was abandoned halfway', async () => {
    const store = new LocalPhotoStore();
    send(store, 'photo', ['old', 'old', 'old'], [0, 1]);
    send(store, 'photo', ['n', 'e', 'w']);
    expect(await read(store.get('photo'))).toBe('new');
  });

  it('evicts and revokes the least recently used photo', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const store = new LocalPhotoStore(2);
    send(store, 'a', ['a']);
    send(store, 'b', ['b']);
    const evicted = store.get('b');
    store.get('a');
    send(store, 'c', ['c']);

    expect(store.get('b')).toBeUndefined();
    expect(store.get('a')).toBeDefined();
    expect(store.get('c')).toBeDefined();
    expect(revoke).toHaveBeenCalledExactlyOnceWith(evicted);
  });

  it('ignores malformed chunks', () => {
    const store = new LocalPhotoStore();
    store.add({ id: 'photo', index: 1, total: 1, data: btoa('a') });
    store.add({ id: 'photo', index: 0, total: 0, data: btoa('a') });
    store.add({ id: 'photo', index: 0, total: 1_000_000, data: btoa('a') });
    store.add({ id: 'photo', index: 0, total: 1, data: '%%%' });
    expect(store.get('photo')).toBeUndefined();
  });
});
