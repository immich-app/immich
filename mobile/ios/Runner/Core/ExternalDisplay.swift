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

  private static var connectedScene: UIWindowScene?
  private static var window: UIWindow?
  private static var replacesMirror = false

  static func sceneDidConnect(_ scene: UIWindowScene) {
    connectedScene = scene
    showContentWindow()
  }

  static func sceneDidDisconnect() {
    window = nil
    connectedScene = nil
  }

  static func show(_ photo: UIImage) {
    currentAssetView.image = photo
    replaceMirrorWithContent()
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
