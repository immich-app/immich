import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/repositories/download.repository.dart';

void main() {
  group('livePhotoVideoFilename', () {
    test('replaces a JPEG extension with MOV', () {
      expect(livePhotoVideoFilename('IMG_0001.jpeg'), 'IMG_0001.MOV');
    });

    test('replaces a JPG extension with MOV', () {
      expect(livePhotoVideoFilename('IMG_0001.JPG'), 'IMG_0001.MOV');
    });

    test('replaces a HEIC extension with MOV', () {
      expect(livePhotoVideoFilename('IMG_0001.HEIC'), 'IMG_0001.MOV');
    });

    test('preserves the filename stem', () {
      expect(livePhotoVideoFilename('img_0001.jpg'), 'img_0001.MOV');
    });

    test('adds an extension when the filename has none', () {
      expect(livePhotoVideoFilename('IMG_0001'), 'IMG_0001.MOV');
    });
  });
}
