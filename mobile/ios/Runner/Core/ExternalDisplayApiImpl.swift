import Photos
import UIKit

class ExternalDisplayApiImpl: ExternalDisplayApi {
  private static let maxPhotoSize = CGSize(width: 3840, height: 2160)

  private static let localPhotoOptions = {
    let localPhotoOptions = PHImageRequestOptions()
    localPhotoOptions.deliveryMode = .highQualityFormat
    localPhotoOptions.isNetworkAccessAllowed = true
    return localPhotoOptions
  }()

  private var viewedPhotoKey: String?

  func showPhoto(photo: ExternalDisplayPhoto) throws {
    let photoKey = Self.key(of: photo)
    viewedPhotoKey = photoKey
    load(photo) { [weak self] loadedPhoto in
      DispatchQueue.main.async {
        guard self?.viewedPhotoKey == photoKey else {
          return
        }
        ExternalDisplay.show(loadedPhoto)
      }
    }
  }

  func setZoom(zoom: Double, centerX: Double, centerY: Double) throws {
    ExternalDisplay.zoomCurrentAsset(zoom: zoom, centerX: centerX, centerY: centerY)
  }

  private static func key(of photo: ExternalDisplayPhoto) -> String? {
    photo.remoteUrl ?? photo.localAssetId
  }

  private func load(_ photo: ExternalDisplayPhoto, completion: @escaping (UIImage) -> Void) {
    if let remoteUrl = photo.remoteUrl {
      loadRemotePhoto(url: remoteUrl, completion: completion)
    } else if let localAssetId = photo.localAssetId {
      loadLocalPhoto(assetId: localAssetId, completion: completion)
    }
  }

  private func loadRemotePhoto(url: String, completion: @escaping (UIImage) -> Void) {
    guard let photoUrl = URL(string: url) else {
      return
    }

    URLSessionManager.shared.session.dataTask(with: photoUrl) { data, _, _ in
      guard let data, let photo = UIImage(data: data) else {
        return
      }
      completion(photo)
    }.resume()
  }

  private func loadLocalPhoto(assetId: String, completion: @escaping (UIImage) -> Void) {
    guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetId], options: nil).firstObject else {
      return
    }

    PHImageManager.default().requestImage(
      for: asset,
      targetSize: Self.maxPhotoSize,
      contentMode: .aspectFit,
      options: Self.localPhotoOptions
    ) { photo, _ in
      guard let photo else {
        return
      }
      completion(photo)
    }
  }
}
