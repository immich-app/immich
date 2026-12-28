import AVKit
import Flutter

final class AirPlayPlayback: NSObject, AirPlayHostApi {
  private enum Renewal {
    case resume, restart
  }

  private let flutterApi: AirPlayFlutterApi
  private let audioSession = AVAudioSession.sharedInstance()
  private let layer = AVPlayerLayer()
  private let player = AVQueuePlayer()
  weak var window: UIWindow?

  private var requestID: Int64?
  private var stoppedRoute: String?
  private var currentPhoto: AirPlayPhoto?
  private var loadingPhoto: Task<Void, Never>?

  private var externalPlaybackObserver: NSKeyValueObservation?
  private var timeControlObserver: NSKeyValueObservation?
  private var itemStatusObserver: NSKeyValueObservation?
  private var itemEndObserver: NSObjectProtocol?

  private var hasStarted = false
  private var isLooping = false
  private var isPaused = false
  private var pausedAt: CMTime?
  private var resumeAt: CMTime?

  private var expiresAt: Date?
  private var renewalTimer: Timer?
  private var renewal: Renewal?

  private var routeID: String? {
    audioSession.currentRoute.outputs.first { $0.portType == .airPlay }?.uid
  }

  var isConnected: Bool { routeID != nil }

  func canStart() -> Bool {
    guard let routeID else { return false }
    return routeID != stoppedRoute
  }

  init(messenger: FlutterBinaryMessenger) {
    flutterApi = AirPlayFlutterApi(binaryMessenger: messenger)
    super.init()
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(routeChanged),
      name: AVAudioSession.routeChangeNotification,
      object: nil
    )
  }

  private func configureAudioSession() throws {
    try audioSession.setCategory(.playback, mode: .moviePlayback, policy: .longFormVideo, options: [])
  }

  func prepareRoutePicker() {
    try? configureAudioSession()
    try? audioSession.setActive(true)
  }

  func load(url: String, requestId: Int64, video: AirPlayVideoSession?) throws {
    do {
      guard isConnected, let url = URL(string: url) else {
        throw PigeonError(code: "AIRPLAY_UNAVAILABLE", message: "Cannot start AirPlay", details: nil)
      }
      if let video {
        try loadVideo(url, id: requestId, session: video)
      } else {
        loadPhoto(url, id: requestId)
      }
    } catch {
      reset()
      throw error
    }
  }

  func stop() {
    stoppedRoute = routeID
    reset()
  }

  func toggle() {
    setPaused(!isPaused)
    if isPaused || !renewIfNeeded() { updatePlayback() }
  }

  @objc private func routeChanged() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if !self.isConnected {
        self.stoppedRoute = nil
        self.finish()
      } else if self.canStart() && self.requestID == nil {
        self.flutterApi.onRouteAvailable { _ in }
      }
    }
  }

  private func preparePlayer() {
    clearRequest()
    guard externalPlaybackObserver == nil else { return }
    player.allowsExternalPlayback = true
    player.actionAtItemEnd = .none
    player.automaticallyWaitsToMinimizeStalling = true
    layer.player = player
    externalPlaybackObserver = player.observe(\.isExternalPlaybackActive, options: [.new]) { [weak self] observed, _ in
      DispatchQueue.main.async {
        guard let self, self.player === observed else { return }
        self.updatePlayback()
      }
    }
  }

  private func loadVideo(_ url: URL, id: Int64, session: AirPlayVideoSession) throws {
    guard session.lifetimeSeconds > 0, let source = url.airPlayVideoURL(token: session.token) else {
      throw PigeonError(code: "INVALID_SOURCE", message: "Invalid AirPlay video source", details: nil)
    }

    let position = session.resume && renewal != .restart ? resumePosition : .zero
    let wasPaused = session.resume && isPaused
    preparePlayer()
    requestID = id
    isPaused = wasPaused
    if position.isNumeric && position.seconds > 0 { resumeAt = position }
    scheduleRenewal(lifetime: TimeInterval(session.lifetimeSeconds))
    try startPlayback(AVPlayerItem(url: source))
  }

  private func loadPhoto(_ url: URL, id: Int64) {
    preparePlayer()
    requestID = id
    isPaused = false
    loadingPhoto = Task { @MainActor [weak self] in
      do {
        let photo = try await AirPlayPhoto.prepare(from: url, session: URLSessionManager.shared.session)
        let asset = AVURLAsset(url: photo.url)
        guard try await asset.load(.isPlayable) else { throw AirPlayPhoto.Failure.encode }
        guard let self, !Task.isCancelled, self.requestID == id else { return }
        guard self.isConnected else { return self.finish() }

        try self.startPlayback(AVPlayerItem(asset: asset), photo: photo)
      } catch {
        guard let self, !Task.isCancelled, self.requestID == id else { return }
        self.finish()
      }
    }
  }

  private func startPlayback(_ item: AVPlayerItem, photo: AirPlayPhoto? = nil) throws {
    if player.currentItem == nil {
      try configureAudioSession()
      try audioSession.setActive(true)
      let host = window ?? UIApplication.shared.connectedScenes
        .compactMap { $0 as? UIWindowScene }
        .first { $0.activationState == .foregroundActive }?.windows.first { $0.isKeyWindow }
      host?.layer.insertSublayer(layer, at: 0)
    }
    observePlayback(of: item)
    if let current = player.currentItem, player.canInsert(item, after: current) {
      player.insert(item, after: current)
      player.advanceToNextItem()
    } else {
      player.replaceCurrentItem(with: item)
    }
    currentPhoto = photo
  }

  private var resumePosition: CMTime {
    if let resumeAt { return resumeAt }
    let now = player.currentTime()
    if now.isNumeric && now.seconds > 0 { return now }
    return pausedAt ?? .zero
  }

  private func setPaused(_ value: Bool) {
    guard isPaused != value else { return }
    isPaused = value
    if value { pausedAt = player.currentTime() }
  }

  private func syncPlaybackState(_ item: AVPlayerItem) {
    guard player.currentItem === item, item.status == .readyToPlay, isConnected,
          player.isExternalPlaybackActive, resumeAt == nil, !isLooping else { return }
    switch player.timeControlStatus {
    case .playing, .waitingToPlayAtSpecifiedRate:
      if player.timeControlStatus == .playing { hasStarted = true }
      guard isPaused, player.rate > 0 else { return }
      setPaused(false)
      if !renewIfNeeded() { pausedAt = nil }
    case .paused:
      guard hasStarted, !isPaused else { return }
      let remaining = item.duration.seconds - item.currentTime().seconds
      if remaining.isFinite && remaining <= 0.25 { return }
      setPaused(true)
    @unknown default:
      break
    }
  }

  private func scheduleRenewal(lifetime: TimeInterval) {
    expiresAt = Date().addingTimeInterval(lifetime)
    renewalTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
      guard let self, !self.isPaused, self.player.timeControlStatus != .paused else { return }
      self.renewIfNeeded()
    }
  }

  @discardableResult
  private func renewIfNeeded(before seconds: TimeInterval = 75, mode: Renewal = .resume) -> Bool {
    guard let id = requestID, isConnected, let expiresAt else { return false }
    if renewal != nil { return true }
    guard expiresAt.timeIntervalSinceNow <= seconds else { return false }
    renewal = mode
    flutterApi.onRenew(requestId: id) { _ in }
    return true
  }

  private func observePlayback(of item: AVPlayerItem) {
    timeControlObserver = player.observe(\.timeControlStatus, options: [.new]) { [weak self, weak item] _, _ in
      DispatchQueue.main.async {
        guard let self, let item else { return }
        self.syncPlaybackState(item)
      }
    }
    itemStatusObserver = item.observe(\.status, options: [.new]) { [weak self] item, _ in
      DispatchQueue.main.async {
        guard let self, self.itemStatusObserver != nil, self.player.currentItem === item else { return }
        if item.status == .failed {
          self.finish()
        } else if item.status == .readyToPlay {
          self.restorePosition(for: item)
        }
      }
    }
    itemEndObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
    ) { [weak self] _ in
      self?.repeatPlayback(of: item)
    }
  }

  private func restorePosition(for item: AVPlayerItem) {
    guard let target = resumeAt else {
      updatePlayback()
      return
    }
    player.seek(to: target) { [weak self] finished in
      DispatchQueue.main.async {
        guard let self, self.itemStatusObserver != nil, self.player.currentItem === item else { return }
        self.resumeAt = nil
        if finished {
          self.updatePlayback()
        } else {
          self.finish()
        }
      }
    }
  }

  private func repeatPlayback(of item: AVPlayerItem) {
    guard player.currentItem === item, itemEndObserver != nil else { return }
    let duration = item.duration.seconds
    if renewIfNeeded(before: duration.isFinite ? duration + 90 : 90, mode: .restart) { return }
    isLooping = true
    player.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] finished in
      DispatchQueue.main.async {
        guard let self, self.itemStatusObserver != nil, self.player.currentItem === item else { return }
        self.isLooping = false
        if finished { self.updatePlayback() }
      }
    }
  }

  private func updatePlayback() {
    guard itemStatusObserver != nil, resumeAt == nil, !isPaused, isConnected,
          player.isExternalPlaybackActive || currentPhoto != nil,
          player.currentItem?.status == .readyToPlay else {
      player.pause()
      return
    }
    player.play()
  }

  private func finish() {
    guard let id = requestID else { return }
    reset()
    flutterApi.onStopped(requestId: id) { _ in }
  }

  private func clearItemObservers() {
    timeControlObserver = nil
    itemStatusObserver = nil
    if let itemEndObserver { NotificationCenter.default.removeObserver(itemEndObserver) }
    itemEndObserver = nil
    hasStarted = false
    isLooping = false
    pausedAt = nil
  }

  private func clearRequest() {
    requestID = nil
    renewalTimer?.invalidate()
    renewalTimer = nil
    expiresAt = nil
    resumeAt = nil
    renewal = nil
    loadingPhoto?.cancel()
    loadingPhoto = nil
    clearItemObservers()
    player.pause()
    isPaused = false
  }

  private func reset() {
    clearRequest()
    externalPlaybackObserver = nil
    player.removeAllItems()
    layer.removeFromSuperlayer()
    currentPhoto = nil
  }

  deinit {
    reset()
  }
}
