import 'dart:async';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/exif.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/theme_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/edit_location.action.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/sheet_tile.widget.dart';
import 'package:immich_mobile/widgets/asset_viewer/detail_panel/exif_map.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import 'package:url_launcher/url_launcher.dart';

class LocationDetails extends ConsumerStatefulWidget {
  final BaseAsset asset;
  final ExifInfo? exifInfo;

  const LocationDetails({super.key, required this.asset, this.exifInfo});

  @override
  ConsumerState createState() => _LocationDetailsState();
}

class _LocationDetailsState extends ConsumerState<LocationDetails> {
  MapLibreMapController? _mapController;

  void _onMapCreated(MapLibreMapController controller) {
    _mapController = controller;
  }

  @override
  void didUpdateWidget(LocationDetails oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.exifInfo != oldWidget.exifInfo) {
      final exif = widget.exifInfo;
      if (exif != null && exif.hasCoordinates) {
        unawaited(_mapController?.moveCamera(CameraUpdate.newLatLng(LatLng(exif.latitude!, exif.longitude!))));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final asset = widget.asset;
    final exifInfo = widget.exifInfo;
    final hasCoordinates = exifInfo?.hasCoordinates ?? false;

    // Guard local assets
    if (asset is! RemoteAsset) {
      return const SizedBox.shrink();
    }

    final editLocation = const EditLocationAction(source: .viewer).create(context, ref);

    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SheetTile(
            title: context.t.location,
            titleStyle: context.textTheme.labelLarge?.copyWith(color: context.colorScheme.onSurfaceSecondary),
            trailing: hasCoordinates && editLocation != null ? const Icon(Icons.edit_location_alt, size: 20) : null,
            onTap: editLocation?.onAction,
          ),
          if (hasCoordinates)
            Padding(
              padding: EdgeInsets.symmetric(horizontal: context.isMobile ? 16.0 : 56.0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ExifMap(
                    exifInfo: exifInfo!,
                    markerId: asset.id,
                    markerAssetThumbhash: asset.thumbHash,
                    onMapCreated: _onMapCreated,
                  ),
                  const SizedBox(height: 16),
                  LocationPlace(exifInfo: exifInfo),
                ],
              ),
            ),
          if (!hasCoordinates)
            SheetTile(
              title: context.t.add_a_location,
              titleStyle: context.textTheme.bodyMedium?.copyWith(
                fontWeight: FontWeight.w600,
                color: context.primaryColor,
              ),
              leading: const Icon(Icons.location_off),
              onTap: editLocation?.onAction,
            ),
        ],
      ),
    );
  }
}

class LocationPlace extends StatelessWidget {
  final ExifInfo exifInfo;

  const LocationPlace({super.key, required this.exifInfo});

  @override
  Widget build(BuildContext context) {
    final landmark = exifInfo.landmark;
    final locationName = exifInfo.locationName;
    final address = exifInfo.address;
    final coordinates = "${exifInfo.latitude?.toStringAsFixed(4)}, ${exifInfo.longitude?.toStringAsFixed(4)}";

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (landmark != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 4.0),
            child: Text(landmark, style: context.textTheme.titleSmall),
          ),
        if (locationName != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 4.0),
            child: Text(locationName, style: context.textTheme.labelLarge),
          ),
        if (address != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 4.0),
            child: Text(address, style: context.textTheme.bodyMedium),
          ),
        Text(coordinates, style: context.textTheme.bodySmall?.copyWith(color: context.colorScheme.onSurfaceSecondary)),
        if (exifInfo.hasGeocodedPlace) const _OpenStreetMapCredit(),
      ],
    );
  }
}

class _OpenStreetMapCredit extends StatelessWidget {
  const _OpenStreetMapCredit();

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: TextButton(
        onPressed: () => unawaited(launchUrl(Uri.parse(kOpenStreetMapCopyright), mode: LaunchMode.externalApplication)),
        style: TextButton.styleFrom(
          padding: EdgeInsets.zero,
          minimumSize: const Size(0, 32),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
        child: Text(context.t.openstreetmap_contributors, style: context.textTheme.bodySmall),
      ),
    );
  }
}
