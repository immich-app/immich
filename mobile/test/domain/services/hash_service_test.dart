import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/services/hash.service.dart';
import 'package:immich_mobile/platform/native_sync_api.g.dart';
import 'package:mocktail/mocktail.dart';

import '../../fixtures/asset.stub.dart';
import '../../infrastructure/repository.mock.dart';
import '../../service.mocks.dart';

void main() {
  late HashService sut;
  late MockLocalAssetRepository mockLocalAssetRepository;
  late MockNativeSyncApi mockNativeSyncApi;

  setUp(() {
    mockLocalAssetRepository = MockLocalAssetRepository();
    mockNativeSyncApi = MockNativeSyncApi();
    when(() => mockLocalAssetRepository.updateHashes(any())).thenAnswer((_) async {});

    sut = HashService(
      localAlbumRepository: MockLocalAlbumRepository(),
      localAssetRepository: mockLocalAssetRepository,
      trashedLocalAssetRepository: MockTrashedLocalAssetRepository(),
      nativeSyncApi: mockNativeSyncApi,
    );
  });

  group('hashLocalAssets', () {
    test('stores the native hash of the given assets', () async {
      final assets = [LocalAssetStub.image1, LocalAssetStub.image2];
      when(() => mockNativeSyncApi.hashAssets(any(), allowNetworkAccess: any(named: 'allowNetworkAccess'))).thenAnswer(
        (_) async => [
          HashResult(assetId: assets[0].id, hash: 'hash-1'),
          HashResult(assetId: assets[1].id, hash: 'hash-2'),
        ],
      );

      await sut.hashLocalAssets(assets);

      verify(() => mockNativeSyncApi.hashAssets([assets[0].id, assets[1].id], allowNetworkAccess: false)).called(1);
      verify(() => mockLocalAssetRepository.updateHashes({assets[0].id: 'hash-1', assets[1].id: 'hash-2'})).called(1);
    });

    test('skips assets the native hasher failed on', () async {
      final assets = [LocalAssetStub.image1, LocalAssetStub.image2];
      when(() => mockNativeSyncApi.hashAssets(any(), allowNetworkAccess: any(named: 'allowNetworkAccess'))).thenAnswer(
        (_) async => [
          HashResult(assetId: assets[0].id, error: 'boom'),
          HashResult(assetId: assets[1].id, hash: 'hash-2'),
        ],
      );

      await sut.hashLocalAssets(assets);

      verify(() => mockLocalAssetRepository.updateHashes({assets[1].id: 'hash-2'})).called(1);
    });
  });
}
