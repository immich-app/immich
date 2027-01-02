import { describe, expect, it } from 'vitest';
import { ConfigFFmpegDto, defaults } from 'src/dtos/config.dto.js';
import { CQMode, ColorTransfer, TranscodeHardwareAcceleration, VideoCodec } from 'src/enum.js';
import { VideoInterfaces, VideoStreamInfo } from 'src/types.js';
import { BaseConfig } from 'src/utils/media.js';
import { probeStub } from 'test/fixtures/media.stub.js';

const inputPath = '/original/asset.mp4';
const artifactPath = '/artifacts/asset.m4s';
const playlistPath = '/tmp/frames.m3u8';
const scoresPath = '/tmp/scores.txt';
const targetResolution = 640;
const crf = 34;

// Satisfies BaseHWConfig.validateDevices() (accepts renderD*/card* prefixes) and auto-resolves to
// /dev/dri/renderD128 since preferredHwDevice is 'auto'.
const videoInterfaces: VideoInterfaces = { dri: ['renderD128'], mali: false };

// 1920x1080, yuv420p, Bt709 (SDR), H.264 - see test/fixtures/media.stub.ts:379
const sdrVideoStream = probeStub.videoStreamH264.videoStream;

// Same stream, but with HDR10 color characteristics, to exercise the tonemap branches.
const hdrVideoStream: VideoStreamInfo = {
  ...sdrVideoStream,
  colorTransfer: ColorTransfer.Smpte2084,
  pixelFormat: 'yuv420p10le',
};

const lowResVideoStream: VideoStreamInfo = { ...sdrVideoStream, width: 426, height: 240 };
const lowResOddVideoStream: VideoStreamInfo = { ...sdrVideoStream, width: 427, height: 241 };

const hlsMuxerTail = [
  '-fps_mode',
  'passthrough',
  '-enc_time_base:v',
  'filter',
  '-an',
  '-f',
  'hls',
  '-hls_segment_type',
  'fmp4',
  '-hls_flags',
  'single_file',
  '-hls_time',
  '0',
  '-hls_list_size',
  '0',
  '-hls_segment_filename',
  artifactPath,
  playlistPath,
  '-map',
  '[scored]',
  '-f',
  'null',
  '-',
];

const getFrameSamplingCommand = (
  ffmpegOverrides: Partial<ConfigFFmpegDto>,
  videoStream: VideoStreamInfo = sdrVideoStream,
  minKeyframeSpacing?: number,
) => {
  const ffmpeg: ConfigFFmpegDto = { ...defaults.ffmpeg, ...ffmpegOverrides };
  const overrideConfig: ConfigFFmpegDto = {
    ...ffmpeg,
    targetVideoCodec: VideoCodec.H264,
    targetResolution: String(targetResolution),
    crf,
    cqMode: CQMode.Icq,
    maxBitrate: '0',
  };
  const config = BaseConfig.create(overrideConfig, videoInterfaces, { strictGop: true, lowLatency: false });
  return config.getFrameSamplingCommand(
    {
      inputPath,
      segmentFilename: artifactPath,
      playlistFilename: playlistPath,
      scoresFilename: scoresPath,
      frameInterval: 1,
      minKeyframeSpacing,
    },
    videoStream,
  );
};

describe('BaseConfig', () => {
  describe('getFrameSamplingCommand', () => {
    it('builds the SW (CPU) command when hardware acceleration is disabled', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Disabled });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]scale=-2:640,fps=1,split[enc][an];[an]scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'libx264',
        '-g',
        '1',
        '-bf',
        '0',
        '-crf',
        '34',
        '-sc_threshold:v',
        '0',
        ...hlsMuxerTail,
      ]);
    });

    it('selects the video stream by its index within the input file', () => {
      const args = getFrameSamplingCommand(
        { accel: TranscodeHardwareAcceleration.Disabled },
        { ...sdrVideoStream, index: 1 },
      );

      expect(args[args.indexOf('-filter_complex') + 1]).toMatch(/^\[0:1]scale=/);
    });

    it('only decodes and selects keyframes when a minimum keyframe spacing is given', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Disabled }, sdrVideoStream, 0.5);

      expect(args.indexOf('-skip_frame')).toBeLessThan(args.indexOf('-i'));
      expect(args[args.indexOf('-skip_frame') + 1]).toBe('nokey');
      expect(args[args.indexOf('-filter_complex') + 1]).toBe(
        String.raw`[0:0]select=key*(isnan(prev_selected_t)+gt(t-prev_selected_t\,0.5)),scale=-2:640,split[enc][an];[an]scdet=threshold=100,metadata=print:file=/tmp/scores.txt[scored]`,
      );
    });

    it('does not upscale a source already smaller than targetResolution (SW path)', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Disabled }, lowResVideoStream);

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]fps=1,split[enc][an];[an]scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'libx264',
        '-g',
        '1',
        '-bf',
        '0',
        '-crf',
        '34',
        '-sc_threshold:v',
        '0',
        ...hlsMuxerTail,
      ]);
    });

    it('still scales an odd-dimensioned low-res source for encoder parity (SW path)', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Disabled }, lowResOddVideoStream);

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]scale=-2:640,fps=1,split[enc][an];[an]scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'libx264',
        '-g',
        '1',
        '-bf',
        '0',
        '-crf',
        '34',
        '-sc_threshold:v',
        '0',
        ...hlsMuxerTail,
      ]);
    });

    it('does not upscale a source already smaller than targetResolution (VAAPI HW path, for parity with SW)', () => {
      const args = getFrameSamplingCommand(
        { accel: TranscodeHardwareAcceleration.Vaapi, accelDecode: true },
        lowResVideoStream,
      );

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-hwaccel',
        'vaapi',
        '-hwaccel_output_format',
        'vaapi',
        '-display_rotation',
        '0',
        '-hwaccel_device',
        '/dev/dri/renderD128',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_vaapi',
        '-g',
        '1',
        '-bf',
        '0',
        '-global_quality:v',
        '34',
        '-rc_mode',
        '4',
        '-idr_interval',
        '0',
        '-low_power',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the VAAPI command with hardware decoding', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Vaapi, accelDecode: true });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-hwaccel',
        'vaapi',
        '-hwaccel_output_format',
        'vaapi',
        '-display_rotation',
        '0',
        '-hwaccel_device',
        '/dev/dri/renderD128',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]scale_vaapi=w=-2:h=640:mode=hq,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_vaapi',
        '-g',
        '1',
        '-bf',
        '0',
        '-global_quality:v',
        '34',
        '-rc_mode',
        '4',
        '-idr_interval',
        '0',
        '-low_power',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the VAAPI command with software decoding', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Vaapi, accelDecode: false });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-init_hw_device',
        'vaapi=accel:/dev/dri/renderD128',
        '-filter_hw_device',
        'accel',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]format=nv12,hwupload=extra_hw_frames=64,scale_vaapi=-2:640:mode=hq:format=nv12,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_vaapi',
        '-g',
        '1',
        '-bf',
        '0',
        '-global_quality:v',
        '34',
        '-rc_mode',
        '4',
        '-idr_interval',
        '0',
        '-low_power',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the QSV command with hardware decoding', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Qsv, accelDecode: true });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-hwaccel',
        'qsv',
        '-hwaccel_output_format',
        'qsv',
        '-async_depth',
        '4',
        '-display_rotation',
        '0',
        '-qsv_device',
        '/dev/dri/renderD128',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]vpp_qsv=w=-1:h=640:scale_mode=hq,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_qsv',
        '-g',
        '1',
        '-bf',
        '0',
        '-global_quality:v',
        '34',
        '-idr_interval',
        '0',
        '-low_power',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the QSV command with software decoding', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Qsv, accelDecode: false });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-init_hw_device',
        'qsv=hw,child_device=/dev/dri/renderD128',
        '-filter_hw_device',
        'hw',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]format=nv12,hwupload=extra_hw_frames=64,scale_qsv=-1:640:mode=hq:format=nv12,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_qsv',
        '-g',
        '1',
        '-bf',
        '0',
        '-global_quality:v',
        '34',
        '-idr_interval',
        '0',
        '-low_power',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the NVENC command with hardware decoding, without -low_power (VAAPI/QSV-only flag)', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Nvenc, accelDecode: true });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-hwaccel',
        'cuda',
        '-hwaccel_output_format',
        'cuda',
        '-display_rotation',
        '0',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]scale_cuda=w=-2:h=640,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_nvenc',
        '-g',
        '1',
        '-bf',
        '0',
        '-cq:v',
        '34',
        '-forced-idr',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the NVENC command with software decoding, without -low_power (VAAPI/QSV-only flag)', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Nvenc, accelDecode: false });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-init_hw_device',
        'cuda=cuda:0',
        '-filter_hw_device',
        'cuda',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]hwupload_cuda,scale_cuda=-2:640:format=nv12,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_nvenc',
        '-g',
        '1',
        '-bf',
        '0',
        '-cq:v',
        '34',
        '-forced-idr',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the RKMPP command with hardware decoding, without an IDR flag or -low_power', () => {
      const args = getFrameSamplingCommand({ accel: TranscodeHardwareAcceleration.Rkmpp, accelDecode: true });

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-hwaccel',
        'rkmpp',
        '-hwaccel_output_format',
        'drm_prime',
        '-afbc',
        'rga',
        '-display_rotation',
        '0',
        '-i',
        inputPath,
        '-filter_complex',
        `[0:0]vpp_rkrga=w=-2:h=640:afbc=1:async_depth=4,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_rkmpp',
        '-g',
        '1',
        '-bf',
        '0',
        '-rc_mode',
        'CQP',
        '-qp_init',
        '34',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the VAAPI command with a tonemap filter chain for HDR source content', () => {
      const args = getFrameSamplingCommand(
        { accel: TranscodeHardwareAcceleration.Vaapi, accelDecode: true },
        hdrVideoStream,
      );

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-hwaccel',
        'vaapi',
        '-hwaccel_output_format',
        'vaapi',
        '-display_rotation',
        '0',
        '-hwaccel_device',
        '/dev/dri/renderD128',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-filter_complex',
        '[0:0]scale_vaapi=w=-2:h=640:mode=hq,hwmap=derive_device=opencl,' +
          'tonemap_opencl=desat=0:format=nv12:matrix=bt709:primaries=bt709:transfer=bt709:range=pc:tonemap=hable:tonemap_mode=lum:peak=100,' +
          `hwmap=derive_device=vaapi:reverse=1,format=vaapi,fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_vaapi',
        '-g',
        '1',
        '-bf',
        '0',
        '-global_quality:v',
        '34',
        '-rc_mode',
        '4',
        '-idr_interval',
        '0',
        '-low_power',
        '1',
        ...hlsMuxerTail,
      ]);
    });

    it('builds the NVENC command with a single tonemap_cuda filter for HDR source content', () => {
      const args = getFrameSamplingCommand(
        { accel: TranscodeHardwareAcceleration.Nvenc, accelDecode: true },
        hdrVideoStream,
      );

      expect(args).toEqual([
        '-nostdin',
        '-nostats',
        '-v',
        'verbose',
        '-hwaccel',
        'cuda',
        '-hwaccel_output_format',
        'cuda',
        '-display_rotation',
        '0',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-filter_complex',
        '[0:0]scale_cuda=w=-2:h=640,tonemap_cuda=desat=0:format=nv12:matrix=bt709:primaries=bt709:transfer=bt709:range=pc:tonemap=hable:tonemap_mode=lum:peak=100,' +
          `fps=1,split[enc][an];[an]hwdownload,format=nv12,scdet=threshold=100,metadata=print:file=${scoresPath}[scored]`,
        '-map',
        '[enc]',
        '-c:v',
        'h264_nvenc',
        '-g',
        '1',
        '-bf',
        '0',
        '-cq:v',
        '34',
        '-forced-idr',
        '1',
        ...hlsMuxerTail,
      ]);
    });
  });
});
