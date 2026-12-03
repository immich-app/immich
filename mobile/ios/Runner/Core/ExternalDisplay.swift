import AVFoundation
import UIKit

enum ExternalDisplay {
  private static let currentAssetView = {
    let currentAssetView = UIImageView()
    currentAssetView.contentMode = .scaleAspectFit
    return currentAssetView
  }()

  private static let contentViewController = {
    let contentViewController = UIViewController()
    embed([currentAssetView], in: contentViewController.view)
    return contentViewController
  }()

  private static var sceneAccessoryRegistration: Any?
  private static var connectedScene: UIWindowScene?
  private static var window: UIWindow?
  private static var replacesMirror = false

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

  static func show(_ photo: UIImage) {
    currentAssetView.transform = .identity
    currentAssetView.image = photo
    replaceMirrorWithContent()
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

  private static func embed(_ subviews: [UIView], in containerView: UIView) {
    for subview in subviews {
      subview.frame = containerView.bounds
      subview.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      subview.backgroundColor = .black
      containerView.addSubview(subview)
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
    window = contentWindow
  }
}
