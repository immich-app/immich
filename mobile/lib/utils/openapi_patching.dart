import 'package:flutter/foundation.dart';
import 'package:openapi/api.dart';

abstract interface class _Dynamic {
  Object? resolve();
}

class _CurrentTimestamp implements _Dynamic {
  const _CurrentTimestamp();

  @override
  Object? resolve() => DateTime.now().toIso8601String();
}

const _now = _CurrentTimestamp();

const _idleQueue = {
  'queueStatus': {'isActive': false, 'isPaused': false},
  'jobCounts': {'active': 0, 'completed': 0, 'failed': 0, 'delayed': 0, 'waiting': 0, 'paused': 0},
};

@visibleForTesting
final Map<String, Map<String, Object?>> openApiPatches = {
  'UserPreferencesResponseDto': {
    'download.includeEmbeddedVideos': false,
    'folders': FoldersResponse(enabled: false, sidebarWeb: false).toJson(),
    'memories': MemoriesResponse(enabled: true, duration: 5, sidebarWeb: false).toJson(),
    'ratings': RatingsResponse(enabled: false).toJson(),
    'people': PeopleResponse(enabled: true, sidebarWeb: false, updateStrategy: PersonUpdateStrategy.everyone).toJson(),
    'tags': TagsResponse(enabled: false, sidebarWeb: false).toJson(),
    'sharedLinks': SharedLinksResponse(enabled: true, sidebarWeb: false).toJson(),
    'cast': CastResponse(gCastEnabled: false).toJson(),
    'albums': {'defaultAssetOrder': 'desc'},
    'recentlyAdded': RecentlyAddedResponse(sidebarWeb: false).toJson(),
    'appriseNotifications': AppriseNotificationsResponse(
      enabled: false,
      albumInvite: true,
      albumUpdate: true,
      urls: const [],
      useServerConfig: false,
      tag: '',
    ).toJson(),
  },
  'PublicConfigDto': {
    'map': PublicConfigMapDto(
      enabled: true,
      lightStyle: 'https://tiles.immich.cloud/v1/style/light.json',
      darkStyle: 'https://tiles.immich.cloud/v1/style/dark.json',
    ).toJson(),
    'ffmpeg': PublicConfigFFmpegDto(realtime: PublicConfigFFmpegRealtimeDto(enabled: false)).toJson(),
    'passkey': {'enabled': false},
  },
  'ServerConfigDto': {
    'mapLightStyleUrl': 'https://tiles.immich.cloud/v1/style/light.json',
    'mapDarkStyleUrl': 'https://tiles.immich.cloud/v1/style/dark.json',
    'minFaces': 3,
  },
  'UserResponseDto': {'profileChangedAt': _now},
  'AssetResponseDto': {'visibility': 'timeline', 'createdAt': _now, 'isEdited': false},
  'AlbumResponseDto': {'isPinned': false},
  'UserAdminResponseDto': {'profileChangedAt': _now, 'clusterGroupId': ''},
  'LoginResponseDto': {'isOnboarded': false},
  'SyncUserV1': {'profileChangedAt': _now, 'hasProfileImage': false},
  'SyncAssetV1': {'isEdited': false},
  'SyncAlbumV3': {'isPinned': false},
  'ServerFeaturesDto': {'ocr': false, 'realtimeTranscoding': false},
  'SearchAssetResponseDto': {'nextCursor': null},
  'MemoriesResponse': {'duration': 5, 'sidebarWeb': false},
  'PeopleResponse': {'updateStrategy': 'everyone'},
  'PersonResponseDto': {'otherPeople': const [], 'sharedBy': const [], 'sharedWith': const []},
  'ServerVersionResponseDto': {'featureLevel': 0},
  'WorkflowResponseDto': {'logging': false},
  'AdminConfigNightlyTasksDto': {'geocoderUpdate': true},
  'AdminConfigGeocoderDto': {
    'updates': 'off',
    'customize': {'region': null, 'mode': null, 'quality': null, 'poiTier': null, 'water': null, 'names': null},
  },
  'GeocoderSelectionDto': {'poiTier': 'none'},
  'GeocoderStatusResponseDto': {'credits': const []},
  'AdminConfigJobDto': {
    'geocoding': {'concurrency': 1},
  },
  'QueuesResponseLegacyDto': {
    'geocoding': _idleQueue,
    'geocoderDataset': _idleQueue,
  },
  'AdminConfigReverseGeocodingDto': {
    'geocoder': {
      'enabled': false,
      'updates': 'off',
      'preset': 'cities',
      'mirrorUrl': 'https://geoshenanigans-reverse-geocoding.t3.tigrisfiles.io/geocoder',
      'customize': {'region': null, 'mode': null, 'quality': null, 'poiTier': null, 'water': null, 'names': null},
    },
  },
  'AdminConfigDto': {
    'passkey': {'enabled': false, 'domain': null, 'additionalDomains': const []},
  },
  'AdminConfigGeneratedImageDto': {'effort': 'medium'},
  'AdminConfigGeneratedFullsizeImageDto': {'effort': 'medium'},
  'AdminConfigNotificationsDto': {
    'apprise': {'enabled': false, 'url': '', 'configId': '', 'username': '', 'password': '', 'timeout': 20},
  },
  'UserConfigDto': {
    'notifications': UserConfigNotificationsDto(
      smtp: UserConfigSmtpDto(enabled: false),
      apprise: UserConfigAppriseDto(enabled: false),
    ).toJson(),
    'passkey': {'enabled': false},
  },
  'UserConfigNotificationsDto': {
    'apprise': {'enabled': false},
  },
};

// ignore: unused-code
void upgradeDto(dynamic value, String targetType) {
  if (value is! Map) {
    return;
  }
  if (targetType == 'GeocoderSelectionDto' && value.containsKey('poi_tier')) {
    value['poiTier'] ??= value['poi_tier'];
  }
  if (targetType == 'AdminConfigGeocoderDto' && value.containsKey('customise')) {
    value['customize'] ??= value['customise'];
  }
  final fields = openApiPatches[targetType];
  if (fields == null) {
    return;
  }
  fields.forEach((key, defaultValue) {
    addDefault(value, key, defaultValue is _Dynamic ? defaultValue.resolve() : defaultValue);
  });
}

void addDefault(dynamic value, String keys, dynamic defaultValue) {
  // Loop through the keys and assign the default value if the key is not present
  final List<String> keyList = keys.split('.');
  dynamic current = value;

  for (int i = 0; i < keyList.length - 1; i++) {
    if (current[keyList[i]] == null) {
      current[keyList[i]] = {};
    }
    current = current[keyList[i]];
  }

  if (current[keyList.last] == null) {
    current[keyList.last] = defaultValue;
  }
}
