import { getAssetBulkActions } from '#lib/services/asset.service.ts';

const { mockShow, mockExecuteMutation, mockClear } = vi.hoisted(() => {
  if (typeof globalThis.matchMedia === 'undefined') {
    Object.defineProperty(globalThis, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
  }
  return {
    mockShow: vi.fn(),
    mockExecuteMutation: vi.fn().mockResolvedValue(undefined),
    mockClear: vi.fn(),
  };
});

vi.mock('@immich/ui', () => ({
  modalManager: { show: mockShow },
  toastManager: { show: vi.fn() },
}));

vi.mock('#lib/queries/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/queries/client.ts')>()),
  executeMutation: mockExecuteMutation,
}));

vi.mock('#lib/managers/asset-multi-select-manager.svelte.ts', () => ({
  assetMultiSelectManager: {
    assets: [{ id: 'asset-1', ownerId: 'user-1' }],
    ownedAssets: [{ id: 'asset-1', ownerId: 'user-1' }],
    clear: mockClear,
  },
}));

vi.mock('#lib/managers/auth-manager.svelte.ts', () => ({
  authManager: { user: { id: 'user-1' } },
}));

vi.mock('#lib/utils/asset-utils.ts', () => ({
  getOwnedAssetsWithWarning: vi.fn().mockReturnValue(['asset-1']),
}));

describe('AssetService', () => {
  const $t = ((key: string) => key) as unknown as Parameters<typeof getAssetBulkActions>[0];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('ChangeDescription', () => {
    it('should update assets when an empty description string is submitted', async () => {
      mockShow.mockResolvedValueOnce('');
      const { ChangeDescription } = getAssetBulkActions($t);

      await ChangeDescription.onAction?.();

      expect(mockExecuteMutation).toHaveBeenCalledTimes(1);
      expect(mockExecuteMutation).toHaveBeenCalledWith(
        expect.any(Function),
        [{ assetBulkUpdateDto: { ids: ['asset-1'], description: '' } }],
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      );
    });

    it('should not update assets when the modal is cancelled (undefined)', async () => {
      mockShow.mockResolvedValueOnce(undefined);
      const { ChangeDescription } = getAssetBulkActions($t);

      await ChangeDescription.onAction?.();

      expect(mockExecuteMutation).not.toHaveBeenCalled();
    });
  });
});
