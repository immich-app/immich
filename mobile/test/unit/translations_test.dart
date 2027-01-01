import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/generated/translations.g.dart';

import '../widget_tester_extensions.dart';

void main() {
  testWidgets('bool select params render the branch they name', (tester) async {
    await tester.pumpConsumerWidget(const SizedBox());

    expect(StaticTranslations.instance.person_hidden(name: 'Jane', hidden: true), 'Jane (hidden)');
    expect(StaticTranslations.instance.person_hidden(name: 'Jane', hidden: false), 'Jane');
  });
}
