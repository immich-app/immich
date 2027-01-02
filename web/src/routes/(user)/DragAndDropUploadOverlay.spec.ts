import { fileUploadHandler } from '#lib/utils/file-uploader.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import DragAndDropUploadOverlay from './DragAndDropUploadOverlay.svelte';

vi.mock('#lib/utils/file-uploader.ts', () => ({
  fileUploadHandler: vi.fn(),
}));

test('uploads a pasted image when its file system entry is unreadable', async ({ settle }) => {
  const file = new File(['content'], 'image.png', { type: 'image/png' });
  const entry = {
    isFile: true,
    isDirectory: false,
    file: (_: FileCallback, reject: ErrorCallback) => reject(new DOMException('Path does not exist', 'NotFoundError')),
  };
  const items = [{ webkitGetAsEntry: () => entry, getAsFile: () => file }];
  const paste = Object.assign(new Event('paste', { bubbles: true }), { clipboardData: { items } });

  await render(DragAndDropUploadOverlay);
  document.body.dispatchEvent(paste);
  await settle();

  expect(fileUploadHandler).toHaveBeenCalledWith(expect.objectContaining({ files: [file] }));
});
