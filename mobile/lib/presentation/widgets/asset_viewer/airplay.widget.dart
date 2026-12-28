import 'dart:async';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/airplay.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/platform/airplay_api.g.dart';
import 'package:immich_mobile/providers/airplay.provider.dart';
import 'package:immich_mobile/providers/asset_viewer/video_player_provider.dart';

void startAirPlay(WidgetRef ref, BaseAsset asset) {
  if (asset.isVideo || asset.isMotionPhoto) {
    unawaited(ref.read(videoPlayerProvider(asset.id).notifier).pause());
  }
  unawaited(ref.read(airPlayProvider.notifier).show(asset, start: true));
}

class AirPlayButton extends ConsumerStatefulWidget {
  const AirPlayButton({super.key});

  @override
  ConsumerState<AirPlayButton> createState() => _AirPlayButtonState();
}

class _AirPlayButtonState extends ConsumerState<AirPlayButton> implements AirPlayPickerFlutterApi {
  int? _viewId;

  void _onPickerCreated(int id) {
    if (!mounted) {
      return;
    }
    _removePicker();
    _viewId = id;
    AirPlayPickerFlutterApi.setUp(this, messageChannelSuffix: id.toString());
  }

  void _removePicker() {
    if (_viewId case final id?) {
      AirPlayPickerFlutterApi.setUp(null, messageChannelSuffix: id.toString());
    }
  }

  @override
  void onSelected() {
    if (!mounted || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    final asset = ref.read(airPlayAssetProvider);
    if (asset != null) {
      startAirPlay(ref, asset);
      context.pop();
    }
  }

  @override
  void dispose() {
    _removePicker();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (ref.watch(airPlayAssetProvider) == null) {
      return const SizedBox.shrink();
    }

    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: kMinInteractiveDimension),
      child: Stack(
        alignment: Alignment.center,
        children: [
          Row(
            mainAxisSize: .min,
            spacing: 8,
            children: [
              Icon(Icons.airplay, color: context.primaryColor),
              Flexible(
                child: Text('AirPlay', style: context.textTheme.labelLarge?.copyWith(color: context.primaryColor)),
              ),
            ],
          ),
          Positioned.fill(
            child: UiKitView(viewType: 'immich/airplay', onPlatformViewCreated: _onPickerCreated),
          ),
        ],
      ),
    );
  }
}

class AirPlayControls extends StatelessWidget {
  const AirPlayControls({super.key});

  static Future<void> open(BuildContext context) {
    return showDialog<void>(context: context, builder: (_) => const _AirPlayDialog());
  }

  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: 'AirPlay',
    icon: const Icon(Icons.airplay, color: Colors.lightBlueAccent),
    onPressed: () => open(context),
  );
}

class _AirPlayDialog extends ConsumerWidget {
  const _AirPlayDialog();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final playback = ref.watch(airPlayProvider.notifier);
    final current = ref.watch(airPlayProvider);

    return AlertDialog(
      title: const Text('AirPlay'),
      content: current != null && current.asset.isVideo
          ? RadioGroup<AirPlayQuality>(
              groupValue: current.quality,
              onChanged: (quality) {
                context.pop();
                if (quality != null) {
                  unawaited(playback.changeQuality(quality));
                }
              },
              child: Column(
                mainAxisSize: .min,
                children: [
                  for (final quality in AirPlayQuality.values)
                    RadioListTile(
                      value: quality,
                      toggleable: true,
                      contentPadding: EdgeInsets.zero,
                      selected: current.quality == quality,
                      title: Text(switch (quality) {
                        .transcoded => context.t.play_transcoded_video,
                        .original => context.t.play_original_video,
                      }),
                    ),
                ],
              ),
            )
          : null,
      actions: [
        IconButton(
          tooltip: context.t.play_or_pause_video,
          icon: const Row(mainAxisSize: .min, children: [Icon(Icons.play_arrow), Icon(Icons.pause)]),
          onPressed: playback.toggle,
        ),
        TextButton(
          onPressed: () {
            unawaited(playback.stop());
            context.pop();
          },
          child: Text(context.t.stop_casting),
        ),
      ],
    );
  }
}
