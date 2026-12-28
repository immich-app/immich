import 'dart:async';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/airplay.widget.dart';
import 'package:immich_mobile/providers/airplay.provider.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/widgets/asset_viewer/cast_dialog.dart';

class CastAction extends ActionBuilder {
  const CastAction();

  @override
  ActionItem create(BuildContext context, WidgetRef ref) {
    if (ref.watch(isAirPlayActiveProvider)) {
      return .new(icon: Icons.airplay, label: 'AirPlay', onAction: () => AirPlayControls.open(context));
    }

    final isCasting = ref.watch(castProvider.select((state) => state.isCasting));
    return .new(
      icon: isCasting ? Icons.cast_connected_rounded : Icons.cast_rounded,
      label: context.t.cast,
      onAction: () => unawaited(
        showDialog<void>(
          context: context,
          builder: (_) => const CastDialog(airPlay: AirPlayButton()),
        ),
      ),
    );
  }
}
