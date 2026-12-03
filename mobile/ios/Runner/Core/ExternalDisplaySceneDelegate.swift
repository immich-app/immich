import UIKit

class ExternalDisplaySceneDelegate: UIResponder, UIWindowSceneDelegate {
  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let externalDisplayScene = scene as? UIWindowScene else {
      return
    }
    ExternalDisplay.sceneDidConnect(externalDisplayScene)
  }

  func sceneDidDisconnect(_ scene: UIScene) {
    ExternalDisplay.sceneDidDisconnect()
  }
}
