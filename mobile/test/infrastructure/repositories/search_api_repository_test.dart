import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' hide AssetVisibility;
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/tag.model.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:immich_mobile/utils/semver.dart';
import 'package:openapi/api.dart' hide SearchFilter;

const _v4 = SemVer(major: 4, minor: 0, patch: 0);

SearchFilter _filter({
  String? context,
  String? filename,
  String? ocr,
  Set<Tag>? tags,
  Set<Person> people = const {},
  SearchLocationFilter location = const SearchLocationFilter(),
  SearchCameraFilter camera = const SearchCameraFilter(),
  SearchDateFilter date = const SearchDateFilter(),
  SearchRatingFilter rating = const SearchRatingFilter(),
  bool isArchive = false,
  bool isFavorite = false,
  bool isNotInAlbum = false,
  AssetType mediaType = AssetType.other,
}) => SearchFilter(
  context: context,
  filename: filename,
  ocr: ocr,
  tags: tags,
  people: people,
  location: location,
  camera: camera,
  date: date,
  rating: rating,
  display: SearchDisplayFilters(isNotInAlbum: isNotInAlbum, isArchive: isArchive, isFavorite: isFavorite),
  mediaType: mediaType,
);

final _fullFilter = _filter(
  context: ' beach ',
  location: const SearchLocationFilter(country: 'Germany'),
  camera: const SearchCameraFilter(make: 'Canon'),
  date: SearchDateFilter(takenAfter: DateTime.utc(2024), takenBefore: DateTime.utc(2025)),
  isArchive: true,
  isFavorite: true,
  isNotInAlbum: true,
  people: {const Person(id: 'person-1', name: 'Alice')},
  tags: {const Tag(id: 'tag-1', value: 'holiday')},
  mediaType: AssetType.video,
  rating: const SearchRatingFilter(rating: Option.some(null)),
);

void main() {
  late http.Request sent;
  late int status;
  late SearchApiRepository repository;

  setUp(() {
    status = 200;
    final apiClient = ApiClient(basePath: 'https://demo.immich.app/api')
      ..client = MockClient((request) async {
        sent = request;
        return http.Response(
          jsonEncode({
            'albums': {'total': 0, 'count': 0, 'items': [], 'facets': []},
            'assets': {'count': 0, 'items': [], 'facets': [], 'nextCursor': 'next-cursor', 'nextPage': '3'},
          }),
          status,
        );
      });
    repository = SearchApiRepository(SearchApi(apiClient));
  });

  Map<String, dynamic> sentBody() => jsonDecode(sent.body) as Map<String, dynamic>;

  group('new search api', () {
    test('maps every filter field onto a smart search', () async {
      final result = await repository.search(_fullFilter, 'cursor-1', _v4);

      expect(sent.url.path, '/api/search/smart');
      expect(sentBody(), {
        'query': 'beach',
        'cursor': 'cursor-1',
        'size': 100,
        'filter': {
          'country': {'eq': 'Germany'},
          'make': {'eq': 'Canon'},
          'takenAt': {'gte': '2024-01-01T00:00:00.000Z', 'lte': '2025-01-01T00:00:00.000Z'},
          'visibility': {'eq': 'archive'},
          'trashedAt': {'eq': null},
          'isFavorite': {'eq': true},
          'hasAlbums': {'eq': false},
          'personIds': {
            'all': ['person-1'],
          },
          'tagIds': {
            'all': ['tag-1'],
          },
          'type': {'eq': 'VIDEO'},
          'rating': {'eq': null},
        },
      });
      expect(result?.nextCursor, 'next-cursor');
    });

    test('sends a metadata search with only the timeline and trash defaults', () async {
      await repository.search(_filter(filename: 'IMG_', tags: const {}), null, _v4);

      expect(sent.url.path, '/api/search/metadata');
      expect(sentBody(), {
        'size': 1000,
        'filter': {
          'originalFileName': {'like': 'IMG_'},
          'visibility': {'eq': 'timeline'},
          'trashedAt': {'eq': null},
        },
      });
    });

    test('maps ocr text and a rating', () async {
      await repository.search(
        _filter(
          ocr: 'receipt',
          rating: const SearchRatingFilter(rating: Option.some(3)),
        ),
        null,
        _v4,
      );

      final filter = sentBody()['filter'] as Map<String, dynamic>;
      expect(filter['ocr'], {'matches': 'receipt'});
      expect(filter['rating'], {'eq': 3});
    });
  });

  // TODO(v5): remove once 3.x servers are unsupported
  group('legacy search api', () {
    const v3 = SemVer(major: 3, minor: 3, patch: 5);

    test('sends the flat fields with a page number and returns the next page', () async {
      final result = await repository.search(
        _filter(
          filename: 'IMG_',
          location: const SearchLocationFilter(city: 'Berlin'),
        ),
        '2',
        v3,
      );

      expect(sent.url.path, '/api/search/metadata');
      expect(sentBody(), {
        'originalFileName': 'IMG_',
        'city': 'Berlin',
        'visibility': 'timeline',
        'personIds': <String>[],
        'page': 2,
        'size': 1000,
      });
      expect(result?.nextCursor, '3');
    });

    test('sends a smart search with every set field and leaves unset ones out', () async {
      await repository.search(_fullFilter, null, v3);

      expect(sent.url.path, '/api/search/smart');
      expect(sentBody(), {
        'query': ' beach ',
        'country': 'Germany',
        'make': 'Canon',
        'takenAfter': '2024-01-01T00:00:00.000Z',
        'takenBefore': '2025-01-01T00:00:00.000Z',
        'visibility': 'archive',
        'rating': null,
        'isFavorite': true,
        'isNotInAlbum': true,
        'personIds': ['person-1'],
        'tagIds': ['tag-1'],
        'type': 'VIDEO',
        'page': 1,
        'size': 100,
      });
    });

    test('throws an ApiException on an error status', () async {
      status = 400;

      await expectLater(repository.search(_filter(), null, v3), throwsA(isA<ApiException>()));
    });
  });
}
