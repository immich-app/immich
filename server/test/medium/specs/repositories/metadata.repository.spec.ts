import { Tags } from 'exiftool-vendored';
import { Kysely } from 'kysely';
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { newDate } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let database: Kysely<DB>;

const tinyJpeg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(MetadataRepository) };
};

beforeAll(async () => {
  database = await getKyselyDB();
});

describe(MetadataRepository.name, () => {
  describe('readTags', () => {
    it.each(['photo.jpg', 'video.mp4'])('should ignore embedded json tags in %s', async (fileName) => {
      const { sut } = setup();
      const dir = mkdtempSync(join(tmpdir(), 'metadata-medium-read-tags'));
      const jpegFile = join(dir, 'source.jpg');
      const file = join(dir, fileName);
      writeFileSync(jpegFile, Buffer.from(tinyJpeg, 'base64'));
      await sut.writeTags(jpegFile, { XiaomiSettings: '{"Hdr":"on"}' } as Partial<Tags>);
      renameSync(jpegFile, file);

      const tags = await sut.readTags(file);

      expect(tags).not.toHaveProperty('Hdr');
    });
  });

  describe('writeTags', () => {
    it('should write an empty description', async () => {
      const { sut } = setup();
      const dir = mkdtempSync(join(tmpdir(), 'metadata-medium-write-tags'));
      const sidecarFile = join(dir, 'sidecar.xmp');

      await sut.writeTags(sidecarFile, { Description: '' });
      expect(readFileSync(sidecarFile).toString()).toEqual(expect.stringContaining('rdf:Description'));
    });

    it('should write an empty tags list', async () => {
      const { sut } = setup();
      const dir = mkdtempSync(join(tmpdir(), 'metadata-medium-write-tags'));
      const sidecarFile = join(dir, 'sidecar.xmp');

      await sut.writeTags(sidecarFile, { TagsList: [] });
      const fileContent = readFileSync(sidecarFile).toString();
      expect(fileContent).toEqual(expect.stringContaining('digiKam:TagsList'));
      expect(fileContent).toEqual(expect.stringContaining('<rdf:li/>'));
    });
  });

  it('should write tags', async () => {
    const { sut } = setup();
    const dir = mkdtempSync(join(tmpdir(), 'metadata-medium-write-tags'));
    const sidecarFile = join(dir, 'sidecar.xmp');

    await sut.writeTags(sidecarFile, {
      Description: 'my-description',
      ImageDescription: 'my-image-description',
      DateTimeOriginal: newDate().toISOString(),
      GPSLatitude: 42,
      GPSLongitude: 69,
      Rating: 3,
      TagsList: ['tagA'],
    });

    const fileContent = readFileSync(sidecarFile).toString();
    expect(fileContent).toEqual(expect.stringContaining('my-description'));
    expect(fileContent).toEqual(expect.stringContaining('my-image-description'));
    expect(fileContent).toEqual(expect.stringContaining('exif:DateTimeOriginal'));
    expect(fileContent).toEqual(expect.stringContaining('<exif:GPSLatitude>42,0.0N</exif:GPSLatitude>'));
    expect(fileContent).toEqual(expect.stringContaining('<exif:GPSLongitude>69,0.0E</exif:GPSLongitude>'));
    expect(fileContent).toEqual(expect.stringContaining('<xmp:Rating>3</xmp:Rating>'));
    expect(fileContent).toEqual(expect.stringContaining('tagA'));
  });
});
