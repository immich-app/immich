import Flutter
import UIKit

enum ExternalDisplay {
  private static let currentAssetView = {
    let currentAssetView = UIImageView()
    currentAssetView.contentMode = .scaleAspectFit
    let logoKey = FlutterDartProject.lookupKey(forAsset: "assets/immich-logo.png")
    let logoPath = Bundle.main.path(forResource: logoKey, ofType: nil)
    currentAssetView.image = logoPath.flatMap(UIImage.init(contentsOfFile:))
    return currentAssetView
  }()

  private static let contentViewController = {
    let contentViewController = UIViewController()
    embed([currentAssetView], in: contentViewController.view)
    return contentViewController
  }()

  private static var window: UIWindow?

  static func sceneDidConnect(_ scene: UIWindowScene) {
    let contentWindow = UIWindow(windowScene: scene)
    contentWindow.rootViewController = contentViewController
    contentWindow.isHidden = false
    window = contentWindow
  }

  static func sceneDidDisconnect() {
    window = nil
  }

  static func show(_ photo: UIImage) {
    currentAssetView.image = photo
  }

  private static func embed(_ subviews: [UIView], in containerView: UIView) {
    for subview in subviews {
      subview.frame = containerView.bounds
      subview.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      subview.backgroundColor = .black
      containerView.addSubview(subview)
    }
  }
}
