import { describe, expect, it } from 'vitest';
import {
  getMinKeyframeSpacing,
  hasExpectedCoverage,
  parseByteRangePlaylist,
  parseFrameTimestamps,
  parseIntervalChangeScores,
} from 'src/utils/frame-sampling.js';

const packetsWithKeyframesAt = (keyframePts: number[], totalDuration: number) => ({
  totalDuration,
  packetCount: totalDuration / 100,
  outputFrames: totalDuration / 100,
  keyframePts,
  keyframeAccDuration: keyframePts.map((pts) => pts + 100),
  keyframeOwnDuration: keyframePts.map(() => 100),
});

describe('parseByteRangePlaylist', () => {
  it('parses each sampled frame byte range from a valid playlist', () => {
    const playlist = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-MAP:URI="asset.m4s",BYTERANGE="813@0"',
      '#EXTINF:1.000000,',
      '#EXT-X-BYTERANGE:3843@813',
      'asset.m4s',
      '#EXTINF:1.000000,',
      '#EXT-X-BYTERANGE:3238@4656',
      'asset.m4s',
      '#EXT-X-ENDLIST',
    ].join('\n');

    expect(parseByteRangePlaylist(playlist)).toEqual({
      byteOffset: [813, 4656],
      byteSize: [3843, 3238],
    });
  });

  it('does not mistake the EXT-X-MAP init segment byte range for a sampled frame', () => {
    const playlist = ['#EXTM3U', '#EXT-X-MAP:URI="asset.m4s",BYTERANGE="813@0"', '#EXT-X-ENDLIST'].join('\n');

    expect(parseByteRangePlaylist(playlist)).toEqual({ byteOffset: [], byteSize: [] });
  });

  it('returns an empty array when no frames were extracted', () => {
    expect(parseByteRangePlaylist('')).toEqual({ byteOffset: [], byteSize: [] });
  });

  it('parses a single frame', () => {
    const playlist = ['#EXTM3U', '#EXT-X-BYTERANGE:100@0', 'asset.m4s', '#EXT-X-ENDLIST'].join('\n');

    expect(parseByteRangePlaylist(playlist)).toEqual({ byteOffset: [0], byteSize: [100] });
  });
});

describe('parseIntervalChangeScores', () => {
  it('parses the mafd score for each frame', () => {
    const scores = [
      'frame:0    pts:0       pts_time:0',
      'lavfi.scd.mafd=0.000',
      'lavfi.scd.score=0.000',
      'frame:1    pts:1       pts_time:1',
      'lavfi.scd.mafd=2.516',
      'lavfi.scd.score=2.516',
    ].join('\n');

    expect(parseIntervalChangeScores(scores)).toEqual([0, 2.516]);
  });

  it('ignores the score line, only reading mafd', () => {
    const scores = ['lavfi.scd.mafd=12.345', 'lavfi.scd.score=99.999'].join('\n');

    expect(parseIntervalChangeScores(scores)).toEqual([12.345]);
  });

  it('returns an empty array when there are no scores', () => {
    expect(parseIntervalChangeScores('')).toEqual([]);
  });
});

describe('parseFrameTimestamps', () => {
  it('parses the timestamp of each frame in milliseconds', () => {
    const scores = [
      'frame:0    pts:0       pts_time:0',
      'lavfi.scd.mafd=0.000',
      'frame:1    pts:30030   pts_time:1.001',
      'lavfi.scd.mafd=2.516',
      'frame:2    pts:1111111020 pts_time:12345.678',
    ].join('\n');

    expect(parseFrameTimestamps(scores)).toEqual([0, 1001, 12_345_678]);
  });

  it('returns an empty array when there are no frames', () => {
    expect(parseFrameTimestamps('')).toEqual([]);
  });
});

describe('getMinKeyframeSpacing', () => {
  const secondsPerTick = 1 / 1000;
  it('allows thinning by whatever the largest gap leaves over', () => {
    const packets = packetsWithKeyframesAt([0, 250, 500, 750], 1000);
    expect(getMinKeyframeSpacing(packets, secondsPerTick, 1)).toBeCloseTo(0.8);
  });

  it('tolerates keyframes slightly further apart than the interval, as with NTSC frame rates', () => {
    const packets = packetsWithKeyframesAt([0, 1001, 2002], 3003);
    expect(getMinKeyframeSpacing(packets, secondsPerTick, 1)).toBeCloseTo(0.049);
  });

  it('rejects a gap between keyframes that exceeds the interval', () => {
    const packets = packetsWithKeyframesAt([0, 500, 2000], 2500);
    expect(getMinKeyframeSpacing(packets, secondsPerTick, 1)).toBeUndefined();
  });

  it('rejects a last keyframe too far from the end', () => {
    const packets = packetsWithKeyframesAt([0, 1000], 5000);
    expect(getMinKeyframeSpacing(packets, secondsPerTick, 1)).toBeUndefined();
  });

  it('rejects a video without keyframes', () => {
    expect(getMinKeyframeSpacing(packetsWithKeyframesAt([], 1000), secondsPerTick, 1)).toBeUndefined();
  });
});

describe('hasExpectedCoverage', () => {
  it('accepts frames covering the video', () => {
    expect(hasExpectedCoverage([0, 1001, 2002], 3, 1)).toBe(true);
  });

  it.each([
    { name: 'no frames', timestamps: [] },
    { name: 'a single frame of a longer video', timestamps: [2000] },
    { name: 'a wide gap', timestamps: [0, 1000, 5000, 6000, 7000, 8000, 9000] },
  ])('rejects $name', ({ timestamps }) => {
    expect(hasExpectedCoverage(timestamps, 10, 1)).toBe(false);
  });
});
