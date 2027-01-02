import { Mocked, vitest } from 'vitest';
import { MediaRepository } from 'src/repositories/media.repository.js';
import type { RepositoryInterface } from 'src/types.js';

export const newMediaRepositoryMock = (): Mocked<RepositoryInterface<MediaRepository>> => {
  return {
    generateThumbnail: vitest.fn().mockImplementation(() => Promise.resolve()),
    writeExif: vitest.fn().mockImplementation(() => Promise.resolve()),
    copyTagGroup: vitest.fn().mockImplementation(() => Promise.resolve()),
    generateThumbhash: vitest.fn().mockResolvedValue(Buffer.from('')),
    decodeImage: vitest.fn().mockResolvedValue({ [Symbol.dispose]: vitest.fn() }),
    getEmbeddedImages: vitest.fn().mockResolvedValue([]),
    probe: vitest.fn(),
    probePackets: vitest.fn().mockResolvedValue({
      totalDuration: 0,
      packetCount: 0,
      outputFrames: 0,
      keyframePts: [],
      keyframeAccDuration: [],
      keyframeOwnDuration: [],
    }),
    transcode: vitest.fn(),
    getVideoFrame: vitest.fn().mockResolvedValue(Buffer.from('')),
    getImageMetadata: vitest.fn().mockResolvedValue({ width: 0, height: 0 }),
    sampleFrames: vitest.fn().mockResolvedValue({ timestampMs: [], byteOffset: [], byteSize: [], intervalChange: [] }),
  };
};
