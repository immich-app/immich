import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:immich_mobile/data/server/api_repository.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' hide AssetVisibility;
import 'package:immich_mobile/domain/models/server_capability.model.dart';
import 'package:immich_mobile/extensions/string_extensions.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:immich_mobile/utils/semver.dart';
import 'package:openapi/api.dart' hide SearchFilter;
import 'package:openapi/api.dart' as api show SearchFilter;

class SearchApiRepository extends ApiRepository {
  final SearchApi _api;

  const SearchApiRepository(this._api);

  /// [cursor] is the `nextCursor` of the previous page, or null for the first page
  Future<({List<AssetResponseDto> items, String? nextCursor})?> search(
    SearchFilter filter,
    String? cursor,
    SemVer serverVersion,
  ) async {
    if (!serverVersion.supports(.searchFilterV1)) {
      return _searchLegacy(filter, cursor == null ? 1 : int.parse(cursor));
    }

    final apiFilter = Optional.present(_toApiFilter(filter));
    final query = filter.context?.trim().nullIfEmpty;
    final assetId = filter.assetId?.nullIfEmpty;

    // the generated list fields default to [], which the server rejects, so every unused one is sent as absent
    final response = await (query != null || assetId != null
        ? _api.searchSmart(
            SmartSearchDto(
              query: _opt(query),
              queryAssetId: _opt(assetId),
              language: _opt(filter.language),
              filter: apiFilter,
              cursor: _opt(cursor),
              size: const Optional.present(100),
              albumIds: const Optional.absent(),
              personIds: const Optional.absent(),
              tagIds: const Optional.absent(),
            ),
          )
        : _api.searchAssets(
            MetadataSearchDto(
              filter: apiFilter,
              cursor: _opt(cursor),
              size: const Optional.present(1000),
              albumIds: const Optional.absent(),
              personIds: const Optional.absent(),
              tagIds: const Optional.absent(),
            ),
          ));

    return response == null ? null : (items: response.assets.items, nextCursor: response.assets.nextCursor);
  }

  api.SearchFilter _toApiFilter(SearchFilter filter) {
    final takenAfter = filter.date.takenAfter;
    final takenBefore = filter.date.takenBefore;

    return api.SearchFilter(
      originalFileName: _opt(filter.filename?.trim().nullIfEmpty).map(_like),
      description: _opt(filter.description?.trim().nullIfEmpty).map(_like),
      ocr: _opt(filter.ocr?.trim().nullIfEmpty).map((ocr) => StringSimilarityFilter(matches: ocr)),
      country: _eq(filter.location.country),
      state: _eq(filter.location.state),
      city: _eq(filter.location.city),
      make: _eq(filter.camera.make),
      model: _eq(filter.camera.model),
      takenAt: takenAfter == null && takenBefore == null
          ? const Optional.absent()
          : Optional.present(DateFilter(gte: _opt(takenAfter), lte: _opt(takenBefore))),
      visibility: Optional.present(
        EnumFilterAssetVisibility(
          eq: Optional.present(_visibility(filter)),
          in_: const Optional.absent(),
          notIn: const Optional.absent(),
        ),
      ),
      trashedAt: Optional.present(DateFilterNullable(eq: const Optional.present(null))),
      isFavorite: filter.display.isFavorite ? Optional.present(BoolFilter(eq: true)) : const Optional.absent(),
      hasAlbums: filter.display.isNotInAlbum ? Optional.present(BoolFilter(eq: false)) : const Optional.absent(),
      personIds: _all(filter.people.map((person) => person.id)),
      tagIds: _all(filter.tags?.map((tag) => tag.id) ?? const []),
      type: _opt(_assetType(filter)).map(
        (type) => EnumFilterAssetType(
          eq: Optional.present(type),
          in_: const Optional.absent(),
          notIn: const Optional.absent(),
        ),
      ),
      rating: filter.rating.rating.toOptional().map(
        (rating) => NumberFilterNullable(
          eq: Optional.present(rating?.toDouble()),
          in_: const Optional.absent(),
          notIn: const Optional.absent(),
        ),
      ),
      or: const Optional.absent(),
    );
  }

  Optional<T> _opt<T extends Object>(T? value) => value == null ? const Optional.absent() : Optional.present(value);

  Optional<StringFilterNullable> _eq(String? value) => _opt(value).map(
    (value) =>
        StringFilterNullable(eq: Optional.present(value), in_: const Optional.absent(), notIn: const Optional.absent()),
  );

  StringPatternFilter _like(String value) =>
      StringPatternFilter(like: Optional.present(value), in_: const Optional.absent(), notIn: const Optional.absent());

  Optional<IdsFilter> _all(Iterable<String> ids) => ids.isEmpty
      ? const Optional.absent()
      : Optional.present(
          IdsFilter(all: Optional.present(ids.toList()), any: const Optional.absent(), none: const Optional.absent()),
        );

  AssetTypeEnum? _assetType(SearchFilter filter) => switch (filter.mediaType) {
    AssetType.image => AssetTypeEnum.IMAGE,
    AssetType.video => AssetTypeEnum.VIDEO,
    _ => null,
  };

  AssetVisibility _visibility(SearchFilter filter) =>
      filter.display.isArchive ? AssetVisibility.archive : AssetVisibility.timeline;

  // TODO(v5): remove once 3.x servers are unsupported
  Future<({List<AssetResponseDto> items, String? nextCursor})> _searchLegacy(SearchFilter filter, int page) async {
    final isSmart = (filter.context?.isNotEmpty ?? false) || (filter.assetId?.isNotEmpty ?? false);
    final type = _assetType(filter);
    final takenAfter = filter.date.takenAfter;
    final takenBefore = filter.date.takenBefore;

    final body = <String, Object?>{
      if (isSmart) ...{
        if (filter.context != null) 'query': filter.context,
        if (filter.assetId != null) 'queryAssetId': filter.assetId,
        if (filter.language != null) 'language': filter.language,
      } else ...{
        if (filter.filename?.isNotEmpty ?? false) 'originalFileName': filter.filename,
        if (filter.description?.isNotEmpty ?? false) 'description': filter.description,
        if (filter.ocr?.isNotEmpty ?? false) 'ocr': filter.ocr,
      },
      if (filter.location.country != null) 'country': filter.location.country,
      if (filter.location.state != null) 'state': filter.location.state,
      if (filter.location.city != null) 'city': filter.location.city,
      if (filter.camera.make != null) 'make': filter.camera.make,
      if (filter.camera.model != null) 'model': filter.camera.model,
      if (takenAfter != null) 'takenAfter': takenAfter.toUtc().toIso8601String(),
      if (takenBefore != null) 'takenBefore': takenBefore.toUtc().toIso8601String(),
      'visibility': _visibility(filter).toJson(),
      if (filter.rating.rating case Some(:final value)) 'rating': value,
      if (filter.display.isFavorite) 'isFavorite': true,
      if (filter.display.isNotInAlbum) 'isNotInAlbum': true,
      'personIds': filter.people.map((person) => person.id).toList(),
      if (filter.tags case final tags?) 'tagIds': tags.map((tag) => tag.id).toList(),
      if (type != null) 'type': type.toJson(),
      'page': page,
      'size': isSmart ? 100 : 1000,
    };

    final response = await _api.apiClient.invokeAPI(
      isSmart ? '/search/smart' : '/search/metadata',
      'POST',
      [],
      body,
      {},
      {},
      'application/json',
    );
    final responseBody = utf8.decode(response.bodyBytes);
    if (response.statusCode >= HttpStatus.badRequest) {
      throw ApiException(response.statusCode, responseBody);
    }

    final json = await compute(jsonDecode, responseBody) as Map<String, dynamic>;
    final assets = json['assets'] as Map<String, dynamic>;
    return (items: AssetResponseDto.listFromJson(assets['items']), nextCursor: assets['nextPage'] as String?);
  }

  Future<List<String>?> getSearchSuggestions(
    SearchSuggestionType type, {
    String? country,
    String? state,
    String? make,
    String? model,
  }) => _api.getSearchSuggestions(type, country: country, state: state, make: make, model: model);
}
