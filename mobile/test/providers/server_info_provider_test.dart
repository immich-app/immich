import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:immich_mobile/infrastructure/repositories/network.repository.dart';
import 'package:immich_mobile/models/server_info/server_config.model.dart';
import 'package:immich_mobile/models/server_info/server_features.model.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/services/api.service.dart';
import 'package:immich_mobile/services/server_info.service.dart';

import '../infrastructure/repository.mock.dart';

void main() {
  const v3_1 = {'major': 3, 'minor': 1, 'patch': 0};
  const v3_2 = {'major': 3, 'minor': 2, 'patch': 0};
  const oauthButtonText = 'Sign in with SSO';

  Map<String, Object> v3_2UserConfig({bool machineLearning = true}) => {
    'ffmpeg': {
      'realtime': {
        'enabled': false,
        'resolutions': [720],
        'videoCodecs': ['h264'],
      },
    },
    'image': {
      'fullsize': {'enabled': false},
      'preview': {'size': 1440},
      'thumbnail': {'size': 250},
    },
    'machineLearning': {
      'enabled': machineLearning,
      'clip': {'enabled': true},
      'duplicateDetection': {'enabled': true},
      'facialRecognition': {'enabled': true, 'minFaces': 3},
      'ocr': {'enabled': true},
    },
    'map': {'enabled': true, 'darkStyle': 'dark.json', 'lightStyle': 'light.json'},
    'oauth': {'autoLaunch': false, 'buttonText': oauthButtonText, 'enabled': true},
    'passwordLogin': {'enabled': false},
    'reverseGeocoding': {'enabled': true},
    'server': {'externalDomain': 'https://photos.example.com', 'loginPageMessage': '', 'publicUsers': true},
    'trash': {'enabled': false, 'days': 14},
    'user': {'deleteDelay': 7},
  };

  const oldEndpoints = {
    '/api/server/features': {
      'configFile': false,
      'duplicateDetection': true,
      'email': false,
      'facialRecognition': true,
      'importFaces': false,
      'map': true,
      'oauth': true,
      'oauthAutoLaunch': false,
      'passwordLogin': false,
      'reverseGeocoding': true,
      'search': true,
      'sidecar': true,
      'smartSearch': true,
      'trash': true,
    },
    '/api/server/config': {
      'externalDomain': '',
      'isInitialized': true,
      'isOnboarded': true,
      'loginPageMessage': '',
      'maintenanceMode': false,
      'oauthButtonText': oauthButtonText,
      'publicUsers': true,
      'trashDays': 30,
      'userDeleteDelay': 7,
    },
  };

  final requests = <String>[];
  setUp(requests.clear);

  ServerInfoNotifier serverInfoNotifier(Map<String, Object> responses) {
    NetworkRepository.client = MockClient((request) async {
      requests.add(request.url.path);
      final body = responses[request.url.path];
      return body == null ? http.Response('', 404) : http.Response(jsonEncode(body), 200);
    });
    final apiService = ApiService()..setEndpoint('https://demo.immich.app/api');

    return ServerInfoNotifier(ServerInfoService(apiService, MockBackupRepository()));
  }

  group('ServerInfoNotifier', () {
    test('reads every value from the user config once logged in', () async {
      final info = await serverInfoNotifier({
        '/api/server/version': v3_2,
        '/api/config': v3_2UserConfig(),
      }).getServerInfo(isLoggedIn: true);

      expect(
        info.serverFeatures,
        const ServerFeatures(
          trash: false,
          map: true,
          oauthEnabled: true,
          passwordLogin: false,
          ocr: true,
          smartSearch: true,
        ),
      );
      expect(
        info.serverConfig,
        const ServerConfig(
          trashDays: 14,
          oauthButtonText: oauthButtonText,
          externalDomain: 'https://photos.example.com',
          mapDarkStyleUrl: 'dark.json',
          mapLightStyleUrl: 'light.json',
        ),
      );
      expect(requests, ['/api/server/version', '/api/config', '/api/server/media-types']);
    });

    test('reads smart search and OCR as off without machine learning', () async {
      final info = await serverInfoNotifier({
        '/api/server/version': v3_2,
        '/api/config': v3_2UserConfig(machineLearning: false),
      }).getServerInfo(isLoggedIn: true);

      expect(info.serverFeatures.smartSearch, false);
      expect(info.serverFeatures.ocr, false);
    });

    test('reads the login values from the public config before login', () async {
      final info = await serverInfoNotifier({
        '/api/server/version': v3_2,
        '/api/public/config': {
          'oauth': {'autoLaunch': false, 'buttonText': oauthButtonText, 'enabled': true},
          'passwordLogin': {'enabled': false},
          'server': {'loginPageMessage': ''},
        },
      }).getServerInfo(isLoggedIn: false);

      expect(info.serverFeatures.oauthEnabled, true);
      expect(info.serverFeatures.passwordLogin, false);
      expect(info.serverConfig.oauthButtonText, oauthButtonText);
      expect(requests, ['/api/server/version', '/api/public/config', '/api/server/media-types']);
    });

    test('reads the old endpoints on a 3.1 server', () async {
      final info = await serverInfoNotifier({
        '/api/server/version': v3_1,
        ...oldEndpoints,
      }).getServerInfo(isLoggedIn: false);

      expect(info.serverFeatures.oauthEnabled, true);
      expect(info.serverFeatures.passwordLogin, false);
      expect(info.serverConfig.oauthButtonText, oauthButtonText);
    });

    test('reads the old endpoints if the next server gives no version', () async {
      final responses = <String, Object>{'/api/server/version': v3_2};
      final notifier = serverInfoNotifier(responses);
      await notifier.getServerInfo(isLoggedIn: false);

      responses
        ..clear()
        ..addAll(oldEndpoints);
      final info = await notifier.getServerInfo(isLoggedIn: false);

      expect(info.serverFeatures.oauthEnabled, true);
      expect(info.serverFeatures.passwordLogin, false);
      expect(info.serverConfig.oauthButtonText, oauthButtonText);
    });
  });
}
