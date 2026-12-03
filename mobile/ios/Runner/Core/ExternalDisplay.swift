import AVFoundation
import UIKit

enum ExternalDisplay {
  private static let previousAssetView = buildAssetView()
  private static let currentAssetView = buildAssetView()
  private static let nextAssetView = buildAssetView()

  private static let currentPageView = {
    let currentPageView = UIView()
    currentPageView.clipsToBounds = true
    embed([currentAssetView], in: currentPageView)
    return currentPageView
  }()

  private static let contentViewController = {
    let contentViewController = UIViewController()
    embed([previousAssetView, currentPageView, nextAssetView], in: contentViewController.view)
    return contentViewController
  }()

  private static var sceneAccessoryRegistration: Any?
  private static var connectedScene: UIWindowScene?
  private static var window: UIWindow?
  private static var replacesMirror = false
  private static var pagePhotoKeys: [String?] = [nil, nil, nil]
  private static var photosKeptAcrossSwipes: [String: UIImage] = [:]
  private static var pageOffset = 0.0

  static func registerSceneAccessory(on rootViewController: UIViewController) {
    guard #available(iOS 27.0, *),
      !ProcessInfo.processInfo.isiOSAppOnMac,
      !ProcessInfo.processInfo.isiOSAppOnVision
    else {
      return
    }

    let sceneConfiguration = UISceneConfiguration(
      name: "external-display",
      sessionRole: .windowExternalDisplayNonInteractive
    )
    let registration = rootViewController.registerSceneAccessory(
      .externalNonInteractive(sceneConfiguration: sceneConfiguration)
    )
    registration.isEnabled = false
    sceneAccessoryRegistration = registration
  }

  static func sceneDidConnect(_ scene: UIWindowScene) {
    connectedScene = scene
    showContentWindow()
  }

  static func sceneDidDisconnect() {
    window = nil
    connectedScene = nil
  }

  static func show(photoKeys: [String?]) -> Set<String> {
    let photoKeysAlreadyOnPages = Set(pagePhotoKeys.compactMap { $0 })
    let photoKeysToLoad = Set(photoKeys.compactMap { $0 }).subtracting(photoKeysAlreadyOnPages)
    pagePhotoKeys = photoKeys
    currentAssetView.transform = .identity

    photosKeptAcrossSwipes = photosKeptAcrossSwipes.filter { photoKeys.contains($0.key) }
    showLoadedPhotos()
    return photoKeysToLoad
  }

  static func show(_ photo: UIImage, forKey photoKey: String) {
    guard pagePhotoKeys.contains(photoKey) else {
      return
    }

    photosKeptAcrossSwipes[photoKey] = photo
    showLoadedPhotos()
  }

  static func slidePages(pageOffset: Double) {
    self.pageOffset = pageOffset
    slidePages()
  }

  static func zoomCurrentAsset(zoom: Double, centerX: Double, centerY: Double) {
    guard let fittedAssetSize else {
      return
    }

    currentAssetView.transform = CGAffineTransform(
      translationX: (0.5 - centerX) * fittedAssetSize.width * zoom,
      y: (0.5 - centerY) * fittedAssetSize.height * zoom
    ).scaledBy(x: zoom, y: zoom)
  }

  private static var fittedAssetSize: CGSize? {
    return currentAssetView.image.map {
      AVMakeRect(aspectRatio: $0.size, insideRect: currentAssetView.bounds).size
    }
  }

  private static func buildAssetView() -> UIImageView {
    let assetView = UIImageView()
    assetView.contentMode = .scaleAspectFit
    return assetView
  }

  private static func embed(_ subviews: [UIView], in containerView: UIView) {
    for subview in subviews {
      subview.frame = containerView.bounds
      subview.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      subview.backgroundColor = .black
      containerView.addSubview(subview)
    }
  }

  private static func showLoadedPhotos() {
    let assetViews = [previousAssetView, currentAssetView, nextAssetView]
    for (assetView, photoKey) in zip(assetViews, pagePhotoKeys) {
      assetView.image = photoKey.flatMap { photosKeptAcrossSwipes[$0] }
    }
    if currentAssetView.image != nil {
      replaceMirrorWithContent()
    }
  }

  private static func slidePages() {
    let pageWidth = contentViewController.view.bounds.width
    let pageViews = [previousAssetView, currentPageView, nextAssetView]
    for (pageNumber, pageView) in zip([-1.0, 0.0, 1.0], pageViews) {
      pageView.transform = CGAffineTransform(translationX: (pageNumber - pageOffset) * pageWidth, y: 0)
    }
  }

  private static func replaceMirrorWithContent() {
    replacesMirror = true
    if #available(iOS 27.0, *) {
      (sceneAccessoryRegistration as? UISceneAccessoryRegistration)?.isEnabled = true
    }
    showContentWindow()
  }

  private static func showContentWindow() {
    guard replacesMirror, window == nil, let connectedScene else {
      return
    }

    let contentWindow = UIWindow(windowScene: connectedScene)
    contentWindow.rootViewController = contentViewController
    contentWindow.isHidden = false
    contentWindow.layoutIfNeeded()
    window = contentWindow
    slidePages()
  }
}
