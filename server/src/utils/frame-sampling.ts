import type { VideoPacketInfo } from 'src/types.js';

const KEYFRAME_GAP_TOLERANCE = 1.05;

/**
Parses the byte-range fMP4 HLS playlist (`.m3u8`) describing a single `EXT-X-MAP`
init segment followed by one `EXT-X-BYTERANGE` entry per sampled frame, e.g.:

```
#EXT-X-MAP:URI="asset.m4s",BYTERANGE="813@0"
#EXTINF:1.000000,
#EXT-X-BYTERANGE:3843@813
asset.m4s
```
*/
export function parseByteRangePlaylist(content: string): { byteOffset: number[]; byteSize: number[] } {
  const byteOffset: number[] = [];
  const byteSize: number[] = [];
  const byteRangeRegex = /^#EXT-X-BYTERANGE:(\d+)@(\d+)/gm;
  for (const match of content.matchAll(byteRangeRegex)) {
    byteSize.push(Number(match[1]));
    byteOffset.push(Number(match[2]));
  }

  return { byteOffset, byteSize };
}

/**
Parses the raw scdet `mafd` (mean absolute frame difference) interval-change score for each sampled frame:

```
frame:0    pts:0       pts_time:0
lavfi.scd.mafd=0.000
lavfi.scd.score=0.000
```
*/
export function parseIntervalChangeScores(content: string): number[] {
  const scores: number[] = [];
  const mafdRegex = /lavfi\.scd\.mafd=([\d.]+)/g;
  for (const match of content.matchAll(mafdRegex)) {
    scores.push(Number(match[1]));
  }
  return scores;
}

export function parseFrameTimestamps(content: string): number[] {
  return Array.from(content.matchAll(/^frame:.*\bpts_time:(\S+)/gm), (match) => Math.round(Number(match[1]) * 1000));
}

export function getMinKeyframeSpacing(
  { keyframePts, keyframeAccDuration, keyframeOwnDuration, totalDuration }: VideoPacketInfo,
  secondsPerTick: number,
  frameInterval: number,
): number | undefined {
  if (keyframePts.length === 0) {
    return;
  }

  const lastKeyframe = keyframePts.length - 1;
  let largestGap = totalDuration - keyframeAccDuration[lastKeyframe] + keyframeOwnDuration[lastKeyframe];
  for (let i = 1; i < keyframePts.length; i++) {
    largestGap = Math.max(largestGap, keyframePts[i] - keyframePts[i - 1]);
  }

  const minSpacing = frameInterval * KEYFRAME_GAP_TOLERANCE - largestGap * secondsPerTick;
  return minSpacing >= 0 ? minSpacing : undefined;
}

export function hasExpectedCoverage(timestampMs: number[], durationSeconds: number, frameInterval: number): boolean {
  if (timestampMs.length === 0) {
    return false;
  }

  const roundingMs = 1;
  const maxGapMs = frameInterval * KEYFRAME_GAP_TOLERANCE * 1000 + roundingMs;
  const hasWideGap = timestampMs.some((timestamp, i) => i > 0 && timestamp - timestampMs[i - 1] > maxGapMs);
  const uncoveredMs = durationSeconds * 1000 - (timestampMs.at(-1)! - timestampMs[0]);
  return !hasWideGap && uncoveredMs <= 2 * maxGapMs;
}
