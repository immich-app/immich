import { uploadManager } from '#lib/managers/upload-manager.svelte.ts';
import { uploadAssetsStore } from '#lib/stores/upload.ts';
import { uploadRequest } from '#lib/utils.ts';
import { test } from '#test/unit/fixtures.ts';
import { setPage } from '#test/unit/mocks/app-state.svelte.ts';
import { AssetMediaStatus, AssetVisibility } from '@immich/sdk';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import DragAndDropUploadOverlay from './DragAndDropUploadOverlay.svelte';

vi.mock('#lib/utils.ts', { spy: true });

test.afterEach(() => {
  uploadAssetsStore.reset();
});

for (const [route, visibility] of [
  ['/(user)/archive/[[photos=photos]]/[[assetId=id]]', AssetVisibility.Archive],
  ['/(user)/locked/[[photos=photos]]/[[assetId=id]]', AssetVisibility.Locked],
  ['/(user)/photos/[[assetId=id]]', null],
] as const) {
  for (const action of ['paste', 'drop']) {
    test(`${action} on ${route} sends the expected upload visibility`, async () => {
      setPage({ route: { id: route } });
      vi.spyOn(uploadManager, 'getExtensions').mockReturnValue(['.jpg']);
      const request = vi
        .mocked(uploadRequest)
        .mockClear()
        .mockResolvedValue({
          status: 201,
          data: { id: crypto.randomUUID(), status: AssetMediaStatus.Created },
        });
      await render(DragAndDropUploadOverlay);

      const transfer = new DataTransfer();
      transfer.items.add(new File(['content'], 'photo.jpg', { type: 'image/jpeg' }));
      const event =
        action === 'paste'
          ? new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true })
          : new DragEvent('drop', { dataTransfer: transfer, bubbles: true });
      document.body.dispatchEvent(event);

      await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
      expect(request.mock.calls[0][0].data.get('visibility')).toBe(visibility);
    });
  }
}
