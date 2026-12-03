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

  func showPhotos(
    previous: ExternalDisplayPhoto?,
    current: ExternalDisplayPhoto?,
    next: ExternalDisplayPhoto?
  ) throws {
    let photos = [previous, current, next]
    let photoKeysToLoad = ExternalDisplay.show(photoKeys: photos.map { $0.flatMap(Self.key) })
    for photo in photos.compactMap({ $0 }) {
      guard let photoKey = Self.key(of: photo), photoKeysToLoad.contains(photoKey) else {
        continue
      }
      load(photo) { loadedPhoto in
        DispatchQueue.main.async {
          ExternalDisplay.show(loadedPhoto, forKey: photoKey)
        }
      }
    }
  }

  func setPageOffset(pageOffset: Double) throws {
    ExternalDisplay.slidePages(pageOffset: pageOffset)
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
