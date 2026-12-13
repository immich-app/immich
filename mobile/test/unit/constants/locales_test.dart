import 'package:easy_localization/src/easy_localization_controller.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/constants/locales.dart';

Locale _restore(Locale saved) =>
    EasyLocalizationController.selectLocaleFrom(supportedLocales, saved, fallbackLocale: defaultLocale);

void main() {
  group('supportedLocales', () {
    test('contains every locale exactly once', () {
      expect(supportedLocales, hasLength(locales.length));
      expect(supportedLocales.toSet(), locales.values.toSet());
    });

    test('restores every saved locale as itself', () {
      for (final locale in locales.values) {
        expect(_restore(locale), locale, reason: 'saved $locale');
      }
    });

    test('restores en_GB as en_GB, not en', () {
      expect(_restore(const Locale('en', 'GB')), const Locale('en', 'GB'));
    });

    test('a device locale with an unlisted country uses the base language', () {
      expect(_restore(const Locale('en', 'US')), const Locale('en'));
    });
  });
}
