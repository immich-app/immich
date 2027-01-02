import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { getAssetActions } from '#lib/services/asset.service.ts';
import { factory } from '#test/common/factories.ts';
import type { AssetResponseDto, UserAdminResponseDto, UserConfigDto } from '@immich/sdk';

const getActions = (asset: AssetResponseDto) => getAssetActions((key) => key as string, asset);

describe('getAssetActions', () => {
  beforeEach(() => {
    authManager.setUser(factory.user() as UserAdminResponseDto);
    authManager.setPreferences(factory.preferences());
    queryClient.setQueryData(getUserConfigQuery().queryKey, {
      machineLearning: { enabled: false, clip: {}, duplicateDetection: {}, facialRecognition: {}, ocr: {} },
      trash: { enabled: true },
    } as UserConfigDto);
  });
  afterEach(() => vi.restoreAllMocks());

  describe('DownloadPhotoOnly', () => {
    const asset = factory.asset({ originalFileName: 'IMG_1.HEIC', livePhotoVideoId: 'video-id' });

    it('should only be available for a live photo', () => {
      expect(getActions(asset).DownloadPhotoOnly.$if?.()).toBe(true);
      expect(getActions(factory.asset({ livePhotoVideoId: null })).DownloadPhotoOnly.$if?.()).toBe(false);
    });

    it('should download the photo without its video', async () => {
      const filenames: string[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        filenames.push(this.download);
      });
      const query = vi.spyOn(queryClient, 'query');
      const action = getActions(asset).DownloadPhotoOnly;

      await action.onAction({ action, event: new MouseEvent('click') });

      await vi.waitFor(() => expect(filenames).toEqual(['IMG_1.HEIC']));
      expect(query).not.toHaveBeenCalled();
    });
  });
});
