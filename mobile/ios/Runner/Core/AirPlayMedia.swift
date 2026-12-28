import AVFoundation
import ImageIO

extension URL {
  func airPlayVideoURL(token: String) -> URL? {
    guard scheme == "https", host != nil, user == nil, password == nil,
          fragment == nil, !token.isEmpty,
          var components = URLComponents(url: self, resolvingAgainstBaseURL: false) else {
      return nil
    }

    let original = path.hasSuffix("/original")
    let pattern = original ? #"/assets/[^/]+/original$"# : #"/assets/[^/]+/video/playback$"#
    guard path.range(of: pattern, options: .regularExpression) != nil,
          query == (original ? "edited=false" : nil) else {
      return nil
    }

    components.queryItems = (components.queryItems ?? []) + [URLQueryItem(name: "sessionKey", value: token)]
    components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    return components.url
  }
}

final class AirPlayPhoto {
  enum Failure: Error { case response, image, encode }

  private static let maxLongEdge = 3840
  private static let maxShortEdge = 2160
  private static let framesPerSecond: CMTimeScale = 2
  private static let duration: CMTimeValue = 60

  let url = FileManager.default.temporaryDirectory
    .appendingPathComponent(UUID().uuidString)
    .appendingPathExtension("mp4")

  deinit {
    try? FileManager.default.removeItem(at: url)
  }

  static func prepare(from url: URL, session: URLSession) async throws -> AirPlayPhoto {
    let (source, response) = try await session.download(for: URLRequest(url: url))
    defer { try? FileManager.default.removeItem(at: source) }
    try Task.checkCancellation()

    guard let http = response as? HTTPURLResponse, http.statusCode == 200,
          response.mimeType?.hasPrefix("image/") == true else {
      throw Failure.response
    }
    return try await encode(source)
  }

  static func encode(_ source: URL) async throws -> AirPlayPhoto {
    let image = try loadImage(source)
    let width = max(2, image.width / 2 * 2)
    let height = max(2, image.height / 2 * 2)
    let photo = AirPlayPhoto()
    let writer = try AVAssetWriter(outputURL: photo.url, fileType: .mp4)
    writer.shouldOptimizeForNetworkUse = true
    let track = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: width,
      AVVideoHeightKey: height,
    ])
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: track, sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: width,
      kCVPixelBufferHeightKey as String: height,
      kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
    ])
    guard writer.canAdd(track) else { throw Failure.encode }
    writer.add(track)
    guard writer.startWriting() else { throw Failure.encode }
    defer {
      if writer.status == .writing { writer.cancelWriting() }
    }

    writer.startSession(atSourceTime: .zero)
    let frame = try makeFrame(from: image, pool: adaptor.pixelBufferPool)
    let frameCount = duration * CMTimeValue(framesPerSecond)
    for index in 0..<frameCount {
      try Task.checkCancellation()
      while !track.isReadyForMoreMediaData {
        guard writer.status == .writing else { throw Failure.encode }
        try await Task.sleep(nanoseconds: 5_000_000)
      }
      let time = CMTime(value: index, timescale: framesPerSecond)
      guard adaptor.append(frame, withPresentationTime: time) else { throw Failure.encode }
    }

    writer.endSession(atSourceTime: CMTime(value: frameCount, timescale: framesPerSecond))
    track.markAsFinished()
    await writer.finishWriting()
    guard writer.status == .completed else { throw Failure.encode }
    return photo
  }

  private static func loadImage(_ source: URL) throws -> CGImage {
    guard let input = CGImageSourceCreateWithURL(source as CFURL, nil),
          let properties = CGImageSourceCopyPropertiesAtIndex(input, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int,
          let height = properties[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0 else {
      throw Failure.image
    }

    let longEdge = max(width, height)
    let shortEdge = min(width, height)
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: min(longEdge, maxLongEdge, maxShortEdge * longEdge / shortEdge),
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(input, 0, options as CFDictionary) else {
      throw Failure.image
    }
    return image
  }

  private static func makeFrame(from image: CGImage, pool: CVPixelBufferPool?) throws -> CVPixelBuffer {
    var buffer: CVPixelBuffer?
    guard let pool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer) == kCVReturnSuccess,
          let buffer, CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess else {
      throw Failure.encode
    }
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }

    let width = CVPixelBufferGetWidth(buffer)
    let height = CVPixelBufferGetHeight(buffer)
    let flags = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
    guard let context = CGContext(
      data: CVPixelBufferGetBaseAddress(buffer),
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: flags
    ) else {
      throw Failure.encode
    }

    let bounds = CGRect(x: 0, y: 0, width: width, height: height)
    let size = CGSize(width: image.width, height: image.height)
    context.setFillColor(gray: 0, alpha: 1)
    context.fill(bounds)
    context.interpolationQuality = .high
    context.draw(image, in: AVMakeRect(aspectRatio: size, insideRect: bounds))
    return buffer
  }
}
