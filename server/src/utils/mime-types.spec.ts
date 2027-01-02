import { mimeTypes } from 'src/utils/mime-types.js';

describe('mimeTypes', () => {
  describe('lookup', () => {
    it.each([
      { filename: 'IMG_0001.jpg', mimeType: 'image/jpeg' },
      { filename: 'IMG_0001.JPG', mimeType: 'image/jpeg' },
      { filename: 'clip.mp4', mimeType: 'video/mp4' },
      { filename: 'photo.dng', mimeType: 'image/dng' },
      { filename: 'DSC_0001.arw', mimeType: 'image/arw' },
      { filename: 'photo.jpg.xmp', mimeType: 'application/xml' },
      { filename: 'notes.txt', mimeType: 'application/octet-stream' },
    ])('should return $mimeType for $filename', ({ filename, mimeType }) => {
      expect(mimeTypes.lookup(filename)).toBe(mimeType);
    });
  });

  describe('raw file', () => {
    it.each([
      { check: 'isRaw', expected: true },
      { check: 'isImage', expected: true },
      { check: 'isVideo', expected: false },
    ] as const)('$check should return $expected for photo.dng', ({ check, expected }) => {
      expect(mimeTypes[check]('photo.dng')).toBe(expected);
    });
  });

  describe('isPossiblyAnimatedImage', () => {
    it.each([
      { filename: 'a.avif', expected: true },
      { filename: 'a.gif', expected: true },
      { filename: 'a.webp', expected: true },
      { filename: 'a.cr3', expected: false },
      { filename: 'a.jpg', expected: false },
      { filename: 'a.tiff', expected: false },
      { filename: 'a.mp4', expected: false },
      { filename: 'a.webm', expected: false },
    ])('should return $expected for $filename', ({ filename, expected }) => {
      expect(mimeTypes.isPossiblyAnimatedImage(filename)).toBe(expected);
    });
  });

  describe('toExtension', () => {
    it('should get an extension for a png file', () => {
      expect(mimeTypes.toExtension('image/png')).toEqual('.png');
    });

    it('should get an extension for a jpeg file', () => {
      expect(mimeTypes.toExtension('image/jpeg')).toEqual('.jpg');
    });

    it('should get an extension from a webp file', () => {
      expect(mimeTypes.toExtension('image/webp')).toEqual('.webp');
    });
  });

  it.each(['image', 'video', 'sidecar', 'profile', 'raw'] as const)(
    'should contain only lowercase %s extensions and mime types',
    (group) => {
      const keys = Object.keys(mimeTypes[group]);
      expect(keys).not.toHaveLength(0);
      expect(keys).toEqual(keys.map((key) => key.toLowerCase()));

      const values = Object.values(mimeTypes[group]).flat();
      expect(values).toEqual(values.map((mimeType) => mimeType.toLowerCase()));
    },
  );

  it('should contain only image mime types in image', () => {
    const values = Object.values(mimeTypes.image).flat();
    expect(values).toEqual(values.filter((mimeType) => mimeType.startsWith('image/')));
  });

  it('should contain only video mime types in video', () => {
    const values = Object.values(mimeTypes.video).flat();
    expect(values).toEqual(
      values.filter((mimeType) => mimeType.startsWith('video/') || mimeType === 'application/mxf'),
    );
  });

  it('should contain only xml mime types in sidecar', () => {
    expect(Object.values(mimeTypes.sidecar).flat()).toEqual(['application/xml', 'text/xml']);
  });
});
