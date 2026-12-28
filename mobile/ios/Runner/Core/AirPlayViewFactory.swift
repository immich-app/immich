import AVKit
import Flutter

final class AirPlayViewFactory: NSObject, FlutterPlatformViewFactory {
  private let playback: AirPlayPlayback
  private let messenger: FlutterBinaryMessenger

  init(messenger: FlutterBinaryMessenger, playback: AirPlayPlayback) {
    self.messenger = messenger
    self.playback = playback
    super.init()
  }

  func create(withFrame frame: CGRect, viewIdentifier viewId: Int64, arguments args: Any?) -> FlutterPlatformView {
    let api = AirPlayPickerFlutterApi(binaryMessenger: messenger, messageChannelSuffix: String(viewId))
    return AirPlayPicker(frame: frame, api: api, playback: playback)
  }
}

private final class AirPlayPicker: NSObject, FlutterPlatformView, AVRoutePickerViewDelegate {
  private let playback: AirPlayPlayback
  private let picker: AVRoutePickerView
  private let api: AirPlayPickerFlutterApi
  private var pending: Task<Void, Never>?

  init(frame: CGRect, api: AirPlayPickerFlutterApi, playback: AirPlayPlayback) {
    self.playback = playback
    self.api = api
    picker = AVRoutePickerView(frame: frame)
    super.init()
    picker.prioritizesVideoDevices = true
    picker.tintColor = .clear
    picker.activeTintColor = .clear
    picker.delegate = self
    picker.accessibilityLabel = "AirPlay"
  }

  func view() -> UIView { picker }

  func routePickerViewWillBeginPresentingRoutes(_ routePickerView: AVRoutePickerView) {
    pending?.cancel()
    playback.prepareRoutePicker()
  }

  func routePickerViewDidEndPresentingRoutes(_ routePickerView: AVRoutePickerView) {
    pending?.cancel()
    pending = Task { @MainActor [weak self] in
      for _ in 0..<50 {
        guard !Task.isCancelled, let window = self?.picker.window else { return }
        if self?.playback.isConnected == true {
          self?.playback.window = window
          self?.api.onSelected { _ in }
          return
        }
        try? await Task.sleep(nanoseconds: 200_000_000)
      }
    }
  }

  deinit { pending?.cancel() }
}
