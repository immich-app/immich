import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/exif.model.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_details/location_details.widget.dart';

import '../../../widget_tester_extensions.dart';

void main() {
  const coordinates = ExifInfo(latitude: 48.8584, longitude: 2.2945);
  final credit = find.byType(TextButton);

  testWidgets('shows the landmark, place and address of a geocoded place above its credit', (tester) async {
    await tester.pumpConsumerWidget(
      LocationPlace(
        exifInfo: coordinates.copyWith(
          isGeocoded: true,
          landmark: 'Eiffel Tower',
          city: 'Paris',
          state: 'Île-de-France',
          address: '5 Avenue Anatole France, Paris',
        ),
      ),
    );

    final lines = ['Eiffel Tower', 'Paris, Île-de-France', '5 Avenue Anatole France, Paris', '48.8584, 2.2945'];
    final tops = lines.map((line) => tester.getTopLeft(find.text(line)).dy).toList();
    expect(tops, orderedEquals([...tops]..sort()));
    expect(tester.getTopLeft(credit).dy, greaterThan(tops.last));
  });

  testWidgets('shows a place from before the geocoder without its credit', (tester) async {
    await tester.pumpConsumerWidget(
      LocationPlace(
        exifInfo: coordinates.copyWith(city: 'Paris', state: 'Île-de-France'),
      ),
    );

    expect(find.text('Paris, Île-de-France'), findsOneWidget);
    expect(credit, findsNothing);
  });

  testWidgets('shows no credit for a geocoder answer without a place', (tester) async {
    await tester.pumpConsumerWidget(LocationPlace(exifInfo: coordinates.copyWith(isGeocoded: true)));

    expect(find.text('48.8584, 2.2945'), findsOneWidget);
    expect(credit, findsNothing);
  });
}
