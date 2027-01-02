import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/user_metadata.model.dart';

void main() {
  group('Preferences.fromMap', () {
    test('shows memories on the timeline when the preference is not stored', () {
      expect(Preferences.fromMap({}).memoriesTimeline, isTrue);
    });

    test('hides memories from the timeline without disabling them', () {
      final preferences = Preferences.fromMap({
        'memories': <String, Object?>{'timeline': false},
      });

      expect(preferences.memoriesTimeline, isFalse);
      expect(preferences.memoriesEnabled, isTrue);
    });
  });
}
