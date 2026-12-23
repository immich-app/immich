import 'package:easy_localization/src/easy_localization_controller.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/constants/locales.dart';

Locale _restore(Locale saved) =>
    EasyLocalizationController.selectLocaleFrom(supportedLocales, saved, fallbackLocale: defaultLocale);

void main() {
  group('supportedLocales', () {
    test('restores every saved locale as itself', () {
      for (final locale in locales.values) {
        expect(_restore(locale), locale, reason: 'saved $locale');
      }
    });

    group('English', () {
      test('en_GB stays en_GB', () {
        expect(_restore(const Locale('en', 'GB')), const Locale('en', 'GB'));
      });

      test('en stays en', () {
        expect(_restore(const Locale('en')), const Locale('en'));
      });

      test('an unlisted country uses en', () {
        expect(_restore(const Locale('en', 'US')), const Locale('en'));
      });
    });

    group('Portuguese', () {
      test('pt_BR stays pt_BR', () {
        expect(_restore(const Locale('pt', 'BR')), const Locale('pt', 'BR'));
      });

      test('pt stays pt', () {
        expect(_restore(const Locale('pt')), const Locale('pt'));
      });

      test('an unlisted country uses pt', () {
        expect(_restore(const Locale('pt', 'PT')), const Locale('pt'));
      });
    });

    group('Chinese', () {
      const hans = Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans');
      const hant = Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant');

      test('Simplified stays Simplified', () {
        expect(_restore(hans), hans);
      });

      test('Traditional stays Traditional', () {
        expect(_restore(hant), hant);
      });
    });

    group('Serbian', () {
      const cyrl = Locale.fromSubtags(languageCode: 'sr', scriptCode: 'Cyrl');
      const latn = Locale.fromSubtags(languageCode: 'sr', scriptCode: 'Latn');

      test('Cyrillic stays Cyrillic', () {
        expect(_restore(cyrl), cyrl);
      });

      test('Latin stays Latin', () {
        expect(_restore(latn), latn);
      });
    });

    test('Cantonese Traditional stays Cantonese Traditional', () {
      const yue = Locale.fromSubtags(languageCode: 'yue', scriptCode: 'Hant');
      expect(_restore(yue), yue);
    });

    test('Norwegian Bokmål nb_NO stays nb_NO', () {
      expect(_restore(const Locale('nb', 'NO')), const Locale('nb', 'NO'));
    });
  });
}
