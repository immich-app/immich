import {
  AUDIO_ENCODER,
  AV1_LEVELS,
  CodecLevel,
  H264_LEVELS,
  HEVC_LEVELS,
  SOFTWARE_VIDEO_ENCODER,
  SUPPORTED_HWA_CODECS,
} from 'src/constants.js';
import { ConfigFFmpegDto } from 'src/dtos/config.dto.js';
import {
  CQMode,
  ColorMatrix,
  ColorPrimaries,
  ColorTransfer,
  DvSignalCompatibility,
  ToneMapping,
  TranscodeHardwareAcceleration,
  TranscodeTarget,
  VideoCodec,
} from 'src/enum.js';
import type {
  AudioStreamInfo,
  BitrateDistribution,
  FrameSamplingOptions,
  HlsCommandOptions,
  TranscodeCommand,
  VideoCodecSWConfig,
  VideoFormat,
  VideoInterfaces,
  VideoStreamInfo,
  VideoTuning,
} from 'src/types.js';

export const isVideoRotated = (videoStream: VideoStreamInfo): boolean => Math.abs(videoStream.rotation) === 90;

// whether the video is portrait once its rotation is applied
export const isVideoVertical = (videoStream: VideoStreamInfo): boolean =>
  videoStream.height > videoStream.width !== isVideoRotated(videoStream);

const transposeDirections: Record<number, string | undefined> = { [-90]: 'clock', 90: 'cclock', 180: 'reversal' };

export const getOutputSize = (videoStream: VideoStreamInfo, targetRes: number) => {
  const factor = Math.max(videoStream.height, videoStream.width) / Math.min(videoStream.height, videoStream.width);
  let larger = Math.round(targetRes * factor);
  if (larger % 2 !== 0) {
    larger -= 1;
  }
  return isVideoVertical(videoStream) ? { width: targetRes, height: larger } : { width: larger, height: targetRes };
};

const pickLevel = (levels: CodecLevel[], frame: number, rate: number) =>
  levels.find((level) => frame <= level.maxFrame && rate <= level.maxRate) ?? levels.at(-1)!;

export const getCodecString = (codec: VideoCodec, width: number, height: number, fps: number): string => {
  switch (codec) {
    case VideoCodec.H264: {
      const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
      return `avc1.6400${pickLevel(H264_LEVELS, macroblocks, macroblocks * fps).token}`;
    }
    case VideoCodec.Hevc: {
      const samples = width * height;
      return `hvc1.1.6.${pickLevel(HEVC_LEVELS, samples, samples * fps).token}.B0`;
    }
    case VideoCodec.Av1: {
      const samples = width * height;
      return `av01.0.${pickLevel(AV1_LEVELS, samples, samples * fps).token}.08`;
    }
    default: {
      throw new Error(`Codec '${codec}' does not support HLS codec strings`);
    }
  }
};

export class BaseConfig implements VideoCodecSWConfig {
  readonly presets = ['veryslow', 'slower', 'slow', 'medium', 'fast', 'faster', 'veryfast', 'superfast', 'ultrafast'];
  protected constructor(
    protected config: ConfigFFmpegDto,
    // eslint-disable-next-line unicorn/no-object-as-default-parameter
    protected tune: VideoTuning = { strictGop: false, lowLatency: false },
  ) {}

  static create(config: ConfigFFmpegDto, interfaces: VideoInterfaces, tune?: VideoTuning) {
    if (config.accel === TranscodeHardwareAcceleration.Disabled) {
      return BaseConfig.getSWCodecConfig(config, tune);
    }
    return BaseConfig.getHWCodecConfig(config, interfaces, tune);
  }

  private static getSWCodecConfig(config: ConfigFFmpegDto, tune?: VideoTuning): VideoCodecSWConfig {
    switch (config.targetVideoCodec) {
      case VideoCodec.H264: {
        return new H264Config(config, tune);
      }
      case VideoCodec.Hevc: {
        return new HEVCConfig(config, tune);
      }
      case VideoCodec.Vp9: {
        return new VP9Config(config, tune);
      }
      case VideoCodec.Av1: {
        return new AV1Config(config, tune);
      }
      default: {
        throw new Error(`Codec '${config.targetVideoCodec}' is unsupported`);
      }
    }
  }

  private static getHWCodecConfig(config: ConfigFFmpegDto, interfaces: VideoInterfaces, tune?: VideoTuning) {
    if (!SUPPORTED_HWA_CODECS[config.accel].includes(config.targetVideoCodec)) {
      throw new Error(
        `${config.accel.toUpperCase()} acceleration does not support codec '${config.targetVideoCodec.toUpperCase()}'. Supported codecs: ${SUPPORTED_HWA_CODECS[config.accel]}`,
      );
    }

    let handler: VideoCodecSWConfig;
    switch (config.accel) {
      case TranscodeHardwareAcceleration.Nvenc: {
        handler = config.accelDecode
          ? new NvencHwDecodeConfig(config, interfaces, tune)
          : new NvencSwDecodeConfig(config, interfaces, tune);
        break;
      }
      case TranscodeHardwareAcceleration.Qsv: {
        handler = config.accelDecode
          ? new QsvHwDecodeConfig(config, interfaces, tune)
          : new QsvSwDecodeConfig(config, interfaces, tune);
        break;
      }
      case TranscodeHardwareAcceleration.Vaapi: {
        handler = config.accelDecode
          ? new VaapiHwDecodeConfig(config, interfaces, tune)
          : new VaapiSwDecodeConfig(config, interfaces, tune);
        break;
      }
      case TranscodeHardwareAcceleration.Rkmpp: {
        handler = config.accelDecode
          ? new RkmppHwDecodeConfig(config, interfaces, tune)
          : new RkmppSwDecodeConfig(config, interfaces, tune);
        break;
      }
      default: {
        throw new Error(`${config.accel.toUpperCase()} acceleration is unsupported`);
      }
    }

    return handler;
  }

  getCommand(target: TranscodeTarget, video: VideoStreamInfo, audio?: AudioStreamInfo, format?: VideoFormat) {
    const isVideoTranscoded = [TranscodeTarget.All, TranscodeTarget.Video].includes(target);
    const options = {
      inputOptions: isVideoTranscoded ? this.getBaseInputOptions(video, format) : [],
      outputOptions: [
        ...this.getBaseOutputOptions(target, video, audio),
        ...this.getPresetOptions(),
        ...this.getBitrateOptions(),
        ...this.getEncoderOptions(),
        '-movflags',
        'faststart',
        '-fps_mode',
        'passthrough',
        '-enc_time_base:v',
        'filter',
        '-v',
        'verbose',
      ],
      twoPass: this.eligibleForTwoPass(),
      progress: { frameCount: video.frameCount, percentInterval: 5 },
    } as TranscodeCommand;
    if (isVideoTranscoded) {
      const filters = this.getFilterOptions(video);
      if (filters.length > 0) {
        options.outputOptions.push('-vf', filters.join(','));
      }
    }

    return options;
  }

  getHlsCommand(options: HlsCommandOptions, video: VideoStreamInfo, audio?: AudioStreamInfo) {
    const isVideoTranscoded = [TranscodeTarget.All, TranscodeTarget.Video].includes(options.target);
    const args: string[] = isVideoTranscoded ? this.getBaseInputOptions(video) : [];
    if (options.seekSeconds) {
      args.push('-ss', String(options.seekSeconds));
    }
    args.push(
      '-nostdin',
      '-nostats',
      '-i',
      options.inputPath,
      ...this.getBaseOutputOptions(options.target, video, audio),
      ...this.getPresetOptions(),
      ...this.getBitrateOptions(),
      ...this.getEncoderOptions(),
      '-copyts',
      '-r',
      `${options.packetCount * options.timeBase}/${options.totalDuration * options.timeBaseNum}`,
      '-avoid_negative_ts',
      'disabled',
      '-f',
      'hls',
      '-hls_time',
      String(options.segmentDuration),
      '-hls_list_size',
      '0',
      '-hls_segment_type',
      'fmp4',
      '-hls_fmp4_init_filename',
      options.initFilename,
      '-hls_segment_options',
      'movflags=+frag_discont',
      '-hls_flags',
      'temp_file',
      '-hls_segment_filename',
      options.segmentFilename,
      '-start_number',
      String(options.startSegment),
    );

    if (isVideoTranscoded) {
      const filters = this.getFilterOptions(video);
      if (filters.length > 0) {
        args.push('-vf', filters.join(','));
      }
    }
    args.push(options.playlistFilename);
    return args;
  }

  getFrameSamplingCommand(options: FrameSamplingOptions, video: VideoStreamInfo): string[] {
    const isKeyframesOnly = options.minKeyframeSpacing !== undefined;
    const filters = isKeyframesOnly
      ? [
          String.raw`select=key*(isnan(prev_selected_t)+gt(t-prev_selected_t\,${options.minKeyframeSpacing}))`,
          ...this.getFilterOptions(video),
        ]
      : [...this.getFilterOptions(video), `fps=${1 / options.frameInterval}`];
    const scoreFilterPrefix =
      this.config.accel === TranscodeHardwareAcceleration.Disabled ? '' : 'hwdownload,format=nv12,';
    const filterComplex = [
      `[0:${video.index}]${filters.join(',')},split[enc][an]`,
      `[an]${scoreFilterPrefix}scdet=threshold=100,metadata=print:file=${options.scoresFilename}[scored]`,
    ].join(';');

    return [
      '-nostdin',
      '-nostats',
      '-v',
      'verbose',
      ...(isKeyframesOnly ? ['-skip_frame', 'nokey'] : []),
      ...this.getBaseInputOptions(video),
      '-i',
      options.inputPath,
      '-filter_complex',
      filterComplex,
      '-map',
      '[enc]',
      '-c:v',
      this.getVideoCodec(),
      '-g',
      '1',
      '-bf',
      '0',
      ...this.getBitrateOptions(),
      ...this.getEncoderOptions(),
      ...this.getFrameSamplingEncoderOptions(),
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
      options.segmentFilename,
      options.playlistFilename,
      '-map',
      '[scored]',
      '-f',
      'null',
      '-',
    ];
  }

  protected getFrameSamplingEncoderOptions(): string[] {
    return [];
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  getBaseInputOptions(videoStream: VideoStreamInfo, format?: VideoFormat): string[] {
    return [];
  }

  getBaseOutputOptions(target: TranscodeTarget, videoStream: VideoStreamInfo, audioStream?: AudioStreamInfo) {
    const videoCodec = [TranscodeTarget.All, TranscodeTarget.Video].includes(target) ? this.getVideoCodec() : 'copy';
    const audioCodec = [TranscodeTarget.All, TranscodeTarget.Audio].includes(target) ? this.getAudioEncoder() : 'copy';

    const options = ['-c:v', videoCodec, '-c:a', audioCodec, '-map', `0:${videoStream.index}`, '-map_metadata', '-1'];
    if (audioStream) {
      options.push('-map', `0:${audioStream.index}`);
      // If there are more than 2 channels sometimes the channel config is broken when re-encoded
      // TODO: Store the number of channels in the db and then set it during the transcoding: -channel_layout 5.1
      if ([TranscodeTarget.All, TranscodeTarget.Audio].includes(target)) {
        options.push('-ac', '2');
      }
    }
    if (this.getBFrames() > -1) {
      options.push('-bf', String(this.getBFrames()));
    }
    if (this.getRefs() > 0) {
      options.push('-refs', String(this.getRefs()));
    }
    if (this.getGopSize() > 0) {
      options.push('-g', String(this.getGopSize()));
      if (this.tune.strictGop) {
        options.push('-keyint_min', String(this.getGopSize()));
      }
    }
    const isHvc =
      this.config.targetVideoCodec === VideoCodec.Hevc && (videoCodec !== 'copy' || videoStream.codecName === 'hevc');
    if (isHvc) {
      options.push('-tag:v', 'hvc1');
    }

    return options;
  }

  getEncoderOptions(): string[] {
    return [];
  }

  getFilterOptions(videoStream: VideoStreamInfo): string[] {
    return [...this.getScaleFilters(videoStream), ...this.getToneMapping(videoStream)];
  }

  getScaleFilters(videoStream: VideoStreamInfo): string[] {
    const filters = [];
    if (this.shouldScale(videoStream)) {
      filters.push(`scale=${this.getScaling(videoStream)}`);
    }
    if (this.shouldConvertFormat(videoStream)) {
      filters.push('format=yuv420p');
    }
    return filters;
  }

  getPresetOptions() {
    return ['-preset', this.config.preset];
  }

  getBitrateOptions() {
    const bitrates = this.getBitrateDistribution();
    if (this.eligibleForTwoPass()) {
      return [
        '-b:v',
        `${bitrates.target}${bitrates.unit}`,
        '-minrate',
        `${bitrates.min}${bitrates.unit}`,
        '-maxrate',
        `${bitrates.max}${bitrates.unit}`,
      ];
    }
    if (bitrates.max > 0) {
      // -bufsize is the peak possible bitrate at any moment, while -maxrate is the max rolling average bitrate
      return [
        `-${this.useCQP() ? 'q:v' : 'crf'}`,
        String(this.config.crf),
        '-maxrate',
        `${bitrates.max}${bitrates.unit}`,
        '-bufsize',
        `${bitrates.max * 2}${bitrates.unit}`,
      ];
    }
    return [`-${this.useCQP() ? 'q:v' : 'crf'}`, String(this.config.crf)];
  }

  getOutputThreadOptions(): Array<string> {
    if (this.config.threads <= 0) {
      return [];
    }
    return ['-threads', String(this.config.threads)];
  }

  eligibleForTwoPass() {
    if (!this.config.twoPass || this.config.accel !== TranscodeHardwareAcceleration.Disabled) {
      return false;
    }

    return this.isBitrateConstrained();
  }

  getBitrateDistribution() {
    const max = this.getMaxBitrateValue();
    const target = Math.ceil(max / 1.45); // recommended by https://developers.google.com/media/vp9/settings/vod
    const min = target / 2;
    const unit = this.getBitrateUnit();

    return { max, target, min, unit } as BitrateDistribution;
  }

  getTargetResolution(videoStream: VideoStreamInfo) {
    let target;
    target =
      this.config.targetResolution === 'original'
        ? Math.min(videoStream.height, videoStream.width)
        : Number.parseInt(this.config.targetResolution);

    if (target % 2 !== 0) {
      target -= 1;
    }

    return target;
  }

  shouldScale(videoStream: VideoStreamInfo) {
    const isOddDimensions = videoStream.height % 2 !== 0 || videoStream.width % 2 !== 0;
    const isLargerThanTarget = Math.min(videoStream.height, videoStream.width) > this.getTargetResolution(videoStream);
    return isOddDimensions || isLargerThanTarget;
  }

  shouldToneMap(videoStream: VideoStreamInfo) {
    return (
      this.config.tonemap !== ToneMapping.Disabled &&
      (videoStream.colorTransfer === ColorTransfer.Smpte2084 || videoStream.colorTransfer === ColorTransfer.AribStdB67)
    );
  }

  shouldConvertFormat(videoStream: VideoStreamInfo) {
    return !this.shouldToneMap(videoStream) && !videoStream.pixelFormat.endsWith('420p');
  }

  getScaling(videoStream: VideoStreamInfo, mult = 2) {
    const targetResolution = this.getTargetResolution(videoStream);
    return this.isFrameVertical(videoStream) ? `${targetResolution}:-${mult}` : `-${mult}:${targetResolution}`;
  }

  // frames reach the filters already rotated, unless decoding with -noautorotate
  isFrameVertical(videoStream: VideoStreamInfo) {
    return isVideoVertical(videoStream);
  }

  isBitrateConstrained() {
    return this.getMaxBitrateValue() > 0;
  }

  getBitrateUnit() {
    const maxBitrate = this.getMaxBitrateValue();
    return this.config.maxBitrate.trim().slice(String(maxBitrate).length) || 'k'; // use inputted unit if provided, else default to kbps
  }

  getMaxBitrateValue() {
    return Number.parseInt(this.config.maxBitrate) || 0;
  }

  getPresetIndex() {
    return this.presets.indexOf(this.config.preset);
  }

  getColors() {
    return {
      primaries: 'bt709',
      transfer: 'bt709',
      matrix: 'bt709',
    };
  }

  getToneMapping(videoStream: VideoStreamInfo, format = 'yuv420p'): string[] {
    if (!this.shouldToneMap(videoStream)) {
      return [];
    }

    const { primaries, transfer, matrix } = this.getColors();
    const options = `tonemapx=tonemap=${this.config.tonemap}:desat=0:p=${primaries}:t=${transfer}:m=${matrix}:r=pc:peak=100:format=${format}`;
    return [options];
  }

  getAudioEncoder(): string {
    return AUDIO_ENCODER[this.config.targetAudioCodec];
  }

  getVideoCodec(): string {
    return SOFTWARE_VIDEO_ENCODER[this.config.targetVideoCodec];
  }

  getBFrames() {
    return this.config.bframes;
  }

  getRefs() {
    return this.config.refs;
  }

  getGopSize() {
    return this.config.gopSize;
  }

  useCQP() {
    return this.config.cqMode === CQMode.Cqp;
  }
}

export class BaseHWConfig extends BaseConfig {
  protected device: string;

  constructor(
    protected config: ConfigFFmpegDto,
    protected interfaces: VideoInterfaces,
    tune?: VideoTuning,
  ) {
    super(config, tune);
    this.device = this.getDevice(interfaces);
  }

  validateDevices(devices: string[]) {
    if (devices.length === 0) {
      throw new Error('No /dev/dri devices found. If using Docker, make sure at least one /dev/dri device is mounted');
    }

    return devices.filter(function (device) {
      return device.startsWith('renderD') || device.startsWith('card');
    });
  }

  getDevice({ dri }: VideoInterfaces) {
    if (this.config.preferredHwDevice === 'auto') {
      // eslint-disable-next-line unicorn/no-array-reduce
      return `/dev/dri/${this.validateDevices(dri).reduce(function (a, b) {
        return a.localeCompare(b) < 0 ? b : a;
      })}`;
    }

    const deviceName = this.config.preferredHwDevice.replace('/dev/dri/', '');
    if (!dri.includes(deviceName)) {
      throw new Error(`Device '${deviceName}' does not exist. If using Docker, make sure this device is mounted`);
    }

    return `/dev/dri/${deviceName}`;
  }

  getVideoCodec(): string {
    return `${this.config.targetVideoCodec}_${this.config.accel}`;
  }

  getGopSize() {
    if (this.config.gopSize <= 0) {
      return 256;
    }
    return this.config.gopSize;
  }

  // hardware-decoded frames keep their stored orientation
  isFrameVertical(videoStream: VideoStreamInfo) {
    return this.config.accelDecode ? videoStream.height > videoStream.width : super.isFrameVertical(videoStream);
  }

  getScaleOptions(videoStream: VideoStreamInfo) {
    const options = [];
    if (this.shouldScale(videoStream)) {
      const [width, height] = this.getScaling(videoStream).split(':', 2);
      options.push(`w=${width}`, `h=${height}`);
    }
    if (this.shouldConvertFormat(videoStream)) {
      options.push('format=nv12');
    }
    return options;
  }

  getTranspose({ rotation }: VideoStreamInfo, prefix: string) {
    const direction = transposeDirections[rotation];
    return direction ? [`${prefix}=${direction}`] : [];
  }

  getHwToneMapping(api: 'cuda' | 'opencl') {
    const { matrix, primaries, transfer } = this.getColors();
    return `tonemap_${api}=desat=0:format=nv12:matrix=${matrix}:primaries=${primaries}:transfer=${transfer}:range=pc:tonemap=${this.config.tonemap}:tonemap_mode=lum:peak=100`;
  }
}

export class ThumbnailConfig extends BaseConfig {
  static create(config: ConfigFFmpegDto): VideoCodecSWConfig {
    return new ThumbnailConfig(config);
  }

  getBaseInputOptions(videoStream: VideoStreamInfo, format?: VideoFormat): string[] {
    // skip_frame nointra skips all frames for some MPEG-TS files. Look at ffmpeg tickets 7950 and 7895 for more details.
    const options =
      format?.formatName === 'mpegts'
        ? ['-sws_flags', 'accurate_rnd+full_chroma_int']
        : ['-skip_frame', 'nointra', '-sws_flags', 'accurate_rnd+full_chroma_int'];

    const metadataOverrides = [];
    if (videoStream.colorPrimaries === ColorPrimaries.Reserved) {
      metadataOverrides.push('colour_primaries=1');
    }

    if (videoStream.colorMatrix === ColorMatrix.Reserved) {
      metadataOverrides.push('matrix_coefficients=1');
    }

    if (videoStream.colorTransfer === ColorTransfer.Reserved) {
      metadataOverrides.push('transfer_characteristics=1');
    }

    if (metadataOverrides.length > 0) {
      // workaround for https://fftrac-bg.ffmpeg.org/ticket/11020
      options.push(`-bsf:${videoStream.index}`, `${videoStream.codecName}_metadata=${metadataOverrides.join(':')}`);
    }

    return options;
  }

  // The first frame, which playback starts on, as an uncompressed 16-bit PNG. Its cICP chunk keeps the frame's light,
  // so the image pipeline makes HDR previews from it as it does from photos.
  getBaseOutputOptions() {
    return ['-frames:v', '1', '-c:v', 'png', '-compression_level', '0', '-f', 'image2pipe'];
  }

  getFilterOptions(videoStream: VideoStreamInfo): string[] {
    const filters = [];
    if (videoStream.dvBlSignalCompatibilityId === DvSignalCompatibility.None) {
      // Without a base layer of its own, the frame needs Dolby Vision's reshaping, which tonemapx applies.
      filters.push('tonemapx=tonemap=none:p=bt2020:t=smpte2084:m=bt2020:r=pc:format=yuv420p10le');
    }
    filters.push('scale=flags=accurate_rnd+full_chroma_int:out_range=pc', 'format=rgb48be');
    return filters;
  }

  getPresetOptions() {
    return [];
  }

  getBitrateOptions() {
    return [];
  }

  eligibleForTwoPass() {
    return false;
  }
}

export class H264Config extends BaseConfig {
  getEncoderOptions(): string[] {
    const out = this.getOutputThreadOptions();
    if (this.tune.strictGop) {
      out.push('-sc_threshold:v', '0');
    }
    if (this.config.threads === 1) {
      out.push('-x264-params', 'frame-threads=1:pools=none');
    }
    return out;
  }
}

export class HEVCConfig extends BaseConfig {
  getEncoderOptions(): string[] {
    const out: string[] = this.getOutputThreadOptions();
    const params: string[] = [];
    if (this.tune.strictGop) {
      params.push('no-scenecut=1', 'no-open-gop=1');
    }
    if (this.config.threads === 1) {
      params.push('frame-threads=1', 'pools=none');
    }
    if (params.length > 0) {
      out.push('-x265-params', params.join(':'));
    }
    return out;
  }
}

export class VP9Config extends BaseConfig {
  getPresetOptions() {
    const speed = Math.min(this.getPresetIndex(), 5); // values over 5 require realtime mode, which is its own can of worms since it overrides -crf and -threads
    if (speed >= 0) {
      return ['-cpu-used', String(speed)];
    }
    return [];
  }

  getBitrateOptions() {
    const bitrates = this.getBitrateDistribution();
    if (bitrates.max > 0 && this.eligibleForTwoPass()) {
      return [
        '-b:v',
        `${bitrates.target}${bitrates.unit}`,
        '-minrate',
        `${bitrates.min}${bitrates.unit}`,
        '-maxrate',
        `${bitrates.max}${bitrates.unit}`,
      ];
    }

    return [`-${this.useCQP() ? 'q:v' : 'crf'}`, String(this.config.crf), '-b:v', `${bitrates.max}${bitrates.unit}`];
  }

  getEncoderOptions(): string[] {
    return ['-row-mt', '1', ...this.getOutputThreadOptions()];
  }

  eligibleForTwoPass() {
    return this.config.twoPass;
  }
}

export class AV1Config extends BaseConfig {
  getPresetOptions() {
    const speed = this.getPresetIndex() + 4; // Use 4 as slowest, giving us an effective range of 4-12 which is far more useful than 0-8
    if (speed >= 0) {
      return ['-preset', String(speed)];
    }
    return [];
  }

  getBitrateOptions() {
    return ['-crf', String(this.config.crf)];
  }

  getEncoderOptions(): string[] {
    const params: string[] = [];
    if (this.tune.lowLatency) {
      params.push('hierarchical-levels=3', 'lookahead=0', 'enable-tf=0');
    }
    if (this.config.threads > 0) {
      params.push(`lp=${this.config.threads}`);
    }
    const bitrates = this.getBitrateDistribution();
    if (bitrates.max > 0) {
      params.push(`mbr=${bitrates.max}${bitrates.unit}`);
    }
    return params.length > 0 ? ['-svtav1-params', params.join(':')] : [];
  }

  eligibleForTwoPass() {
    return this.config.twoPass;
  }
}

export class NvencSwDecodeConfig extends BaseHWConfig {
  getDevice() {
    return '0';
  }

  getBaseInputOptions() {
    return ['-init_hw_device', `cuda=cuda:${this.device}`, '-filter_hw_device', 'cuda'];
  }

  getBaseOutputOptions(target: TranscodeTarget, videoStream: VideoStreamInfo, audioStream?: AudioStreamInfo) {
    const options = [
      // below settings recommended from https://docs.nvidia.com/video-technologies/video-codec-sdk/12.0/ffmpeg-with-nvidia-gpu/index.html#command-line-for-latency-tolerant-high-quality-transcoding
      '-tune',
      'hq',
      '-qmin',
      '0',
      '-rc-lookahead',
      '20',
      '-i_qfactor',
      '0.75',
      ...super.getBaseOutputOptions(target, videoStream, audioStream),
    ];
    if (this.getBFrames() > 0) {
      options.push('-b_ref_mode', 'middle', '-b_qfactor', '1.1');
    }
    if (this.config.temporalAQ) {
      options.push('-temporal-aq', '1');
    }
    return options;
  }

  getFilterOptions(videoStream: VideoStreamInfo) {
    return [...this.getToneMapping(videoStream), 'hwupload_cuda', ...this.getScaleFilters(videoStream)];
  }

  getScaleFilters(videoStream: VideoStreamInfo) {
    return this.shouldScale(videoStream) ? [`scale_cuda=${this.getScaling(videoStream)}:format=nv12`] : [];
  }

  getPresetOptions() {
    let presetIndex = this.getPresetIndex();
    if (presetIndex < 0) {
      return [];
    }
    presetIndex = 7 - Math.min(6, presetIndex); // map to p1-p7; p7 is the highest quality, so reverse index
    return ['-preset', `p${presetIndex}`];
  }

  getBitrateOptions() {
    const bitrates = this.getBitrateDistribution();
    if (bitrates.max > 0 && this.config.twoPass) {
      return [
        '-b:v',
        `${bitrates.target}${bitrates.unit}`,
        '-maxrate',
        `${bitrates.max}${bitrates.unit}`,
        '-bufsize',
        `${bitrates.target}${bitrates.unit}`,
        '-multipass',
        '2',
      ];
    }
    return bitrates.max > 0
      ? [
          '-cq:v',
          String(this.config.crf),
          '-maxrate',
          `${bitrates.max}${bitrates.unit}`,
          '-bufsize',
          `${bitrates.target}${bitrates.unit}`,
        ]
      : ['-cq:v', String(this.config.crf)];
  }

  getEncoderOptions(): string[] {
    const out = this.getOutputThreadOptions();
    if (this.tune.strictGop) {
      out.push('-forced-idr', '1');
    }
    return out;
  }

  getRefs() {
    const bframes = this.getBFrames();
    if (bframes > 0 && bframes < 3 && this.config.refs < 3) {
      return 0;
    }
    return this.config.refs;
  }
}

export class NvencHwDecodeConfig extends NvencSwDecodeConfig {
  getBaseInputOptions() {
    return ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda', '-display_rotation', '0', '-threads', '1'];
  }

  getFilterOptions(videoStream: VideoStreamInfo) {
    return [
      ...this.getScaleFilters(videoStream),
      ...this.getToneMapping(videoStream),
      ...this.getTranspose(videoStream, 'transpose_cuda=dir'),
    ];
  }

  getScaleFilters(videoStream: VideoStreamInfo) {
    const options = this.getScaleOptions(videoStream);
    return options.length > 0 ? [`scale_cuda=${options.join(':')}`] : [];
  }

  getToneMapping(videoStream: VideoStreamInfo) {
    return this.shouldToneMap(videoStream) ? [this.getHwToneMapping('cuda')] : [];
  }

  getEncoderOptions(): string[] {
    return this.tune.strictGop ? ['-forced-idr', '1'] : [];
  }
}

export class QsvSwDecodeConfig extends BaseHWConfig {
  getBaseInputOptions() {
    return ['-init_hw_device', `qsv=hw,child_device=${this.device}`, '-filter_hw_device', 'hw'];
  }

  getBaseOutputOptions(target: TranscodeTarget, videoStream: VideoStreamInfo, audioStream?: AudioStreamInfo) {
    const options = super.getBaseOutputOptions(target, videoStream, audioStream);
    // VP9 requires enabling low power mode https://git.ffmpeg.org/gitweb/ffmpeg.git/commit/33583803e107b6d532def0f9d949364b01b6ad5a
    if (this.config.targetVideoCodec === VideoCodec.Vp9) {
      options.push('-low_power', '1');
    }
    return options;
  }

  getFilterOptions(videoStream: VideoStreamInfo) {
    const format = this.shouldToneMap(videoStream) ? this.getToneMapping(videoStream, 'nv12') : ['format=nv12'];
    return [...format, 'hwupload=extra_hw_frames=64', ...this.getScaleFilters(videoStream)];
  }

  getScaleFilters(videoStream: VideoStreamInfo) {
    return this.shouldScale(videoStream) ? [`scale_qsv=${this.getScaling(videoStream)}:mode=hq:format=nv12`] : [];
  }

  getPresetOptions() {
    let presetIndex = this.getPresetIndex();
    if (presetIndex < 0) {
      return [];
    }
    presetIndex = Math.min(6, presetIndex) + 1; // 1 to 7
    return ['-preset', String(presetIndex)];
  }

  getBitrateOptions() {
    const options = [`-${this.useCQP() ? 'q:v' : 'global_quality:v'}`, String(this.config.crf)];
    const bitrates = this.getBitrateDistribution();
    if (bitrates.max > 0) {
      // Workaround for https://github.com/immich-app/immich/issues/29220, to be revisited
      // QSV seems to ignore -maxrate without -b:v
      // -b:v alongside global_quality uses QVBR
      if (!this.useCQP()) {
        options.push('-b:v', `${bitrates.target}${bitrates.unit}`);
      }
      options.push('-maxrate', `${bitrates.max}${bitrates.unit}`, '-bufsize', `${bitrates.max * 2}${bitrates.unit}`);
    }
    return options;
  }

  // recommended from https://github.com/intel/media-delivery/blob/master/doc/benchmarks/intel-iris-xe-max-graphics/intel-iris-xe-max-graphics.md
  getBFrames() {
    if (this.config.bframes < 0) {
      return 7;
    }
    return this.config.bframes;
  }

  getRefs() {
    if (this.config.refs <= 0) {
      return 5;
    }
    return this.config.refs;
  }

  useCQP() {
    return this.config.cqMode === CQMode.Cqp || this.config.targetVideoCodec === VideoCodec.Vp9;
  }

  getScaling(videoStream: VideoStreamInfo): string {
    return super.getScaling(videoStream, 1);
  }

  getEncoderOptions(): string[] {
    const out = this.getOutputThreadOptions();
    if (this.tune.strictGop) {
      out.push('-idr_interval', '0');
    }
    return out;
  }

  protected getFrameSamplingEncoderOptions(): string[] {
    return ['-low_power', '1'];
  }
}

export class QsvHwDecodeConfig extends QsvSwDecodeConfig {
  getBaseInputOptions() {
    return [
      '-hwaccel',
      'qsv',
      '-hwaccel_output_format',
      'qsv',
      '-async_depth',
      '4',
      '-display_rotation',
      '0',
      '-qsv_device',
      this.device,
      '-threads',
      '1',
    ];
  }

  getFilterOptions(videoStream: VideoStreamInfo) {
    return [...this.getScaleFilters(videoStream), ...this.getToneMapping(videoStream)];
  }

  getScaleFilters(videoStream: VideoStreamInfo) {
    const options = [...this.getScaleOptions(videoStream), ...this.getTranspose(videoStream, 'transpose')];
    return options.length > 0 ? [`vpp_qsv=${options.join(':')}:scale_mode=hq`] : [];
  }

  getToneMapping(videoStream: VideoStreamInfo) {
    return this.shouldToneMap(videoStream)
      ? ['hwmap=derive_device=opencl', this.getHwToneMapping('opencl'), 'hwmap=derive_device=qsv:reverse=1,format=qsv']
      : [];
  }
}

export class VaapiSwDecodeConfig extends BaseHWConfig {
  getBaseInputOptions() {
    return ['-init_hw_device', `vaapi=accel:${this.device}`, '-filter_hw_device', 'accel'];
  }

  getFilterOptions(videoStream: VideoStreamInfo) {
    // some drivers (e.g. Mesa radeonsi on AMD) reject yuv420p surfaces and FFmpeg doesn't auto-convert for VAAPI
    const format = this.shouldToneMap(videoStream) ? this.getToneMapping(videoStream, 'nv12') : ['format=nv12'];
    return [...format, 'hwupload=extra_hw_frames=64', ...this.getScaleFilters(videoStream)];
  }

  getScaleFilters(videoStream: VideoStreamInfo) {
    return this.shouldScale(videoStream) ? [`scale_vaapi=${this.getScaling(videoStream)}:mode=hq:format=nv12`] : [];
  }

  getPresetOptions() {
    let presetIndex = this.getPresetIndex();
    if (presetIndex < 0) {
      return [];
    }
    presetIndex = Math.min(6, presetIndex) + 1; // 1 to 7
    return ['-compression_level', String(presetIndex)];
  }

  getBitrateOptions() {
    const bitrates = this.getBitrateDistribution();
    const options = [];

    if (this.config.targetVideoCodec === VideoCodec.Vp9) {
      options.push('-bsf:v', 'vp9_raw_reorder,vp9_superframe');
    }

    // VAAPI doesn't allow setting both quality and max bitrate
    if (bitrates.max > 0) {
      options.push(
        '-b:v',
        `${bitrates.target}${bitrates.unit}`,
        '-maxrate',
        `${bitrates.max}${bitrates.unit}`,
        '-minrate',
        `${bitrates.min}${bitrates.unit}`,
        '-rc_mode',
        '3',
      ); // variable bitrate
    } else if (this.useCQP()) {
      options.push('-qp:v', String(this.config.crf), '-global_quality:v', String(this.config.crf), '-rc_mode', '1');
    } else {
      options.push('-global_quality:v', String(this.config.crf), '-rc_mode', '4');
    }

    return options;
  }

  useCQP() {
    return this.config.cqMode !== CQMode.Icq || this.config.targetVideoCodec === VideoCodec.Vp9;
  }

  getEncoderOptions(): string[] {
    const out = this.getOutputThreadOptions();
    if (this.tune.strictGop) {
      out.push('-idr_interval', '0');
    }
    return out;
  }

  protected getFrameSamplingEncoderOptions(): string[] {
    return ['-low_power', '1'];
  }
}

export class VaapiHwDecodeConfig extends VaapiSwDecodeConfig {
  getBaseInputOptions() {
    return [
      '-hwaccel',
      'vaapi',
      '-hwaccel_output_format',
      'vaapi',
      '-display_rotation',
      '0',
      '-hwaccel_device',
      this.device,
      '-threads',
      '1',
    ];
  }

  getFilterOptions(videoStream: VideoStreamInfo) {
    return [
      ...this.getScaleFilters(videoStream),
      ...(this.shouldToneMap(videoStream)
        ? this.getToneMapping(videoStream)
        : this.getTranspose(videoStream, 'transpose_vaapi=dir')),
    ];
  }

  getScaleFilters(videoStream: VideoStreamInfo) {
    const options = this.getScaleOptions(videoStream);
    return options.length > 0 ? [`scale_vaapi=${options.join(':')}:mode=hq`] : [];
  }

  getToneMapping(videoStream: VideoStreamInfo) {
    return [
      'hwmap=derive_device=opencl',
      this.getHwToneMapping('opencl'),
      // the reverse hwmap must directly follow an OpenCL filter
      ...this.getTranspose(videoStream, 'transpose_opencl=dir'),
      'hwmap=derive_device=vaapi:reverse=1,format=vaapi',
    ];
  }
}

export class RkmppSwDecodeConfig extends BaseHWConfig {
  getPresetOptions() {
    switch (this.config.targetVideoCodec) {
      case VideoCodec.H264: {
        // from ffmpeg_mpp help, commonly referred to as H264 level 5.1
        return ['-level', '51'];
      }
      case VideoCodec.Hevc: {
        // from ffmpeg_mpp help, commonly referred to as HEVC level 5.1
        return ['-level', '153'];
      }
      default: {
        throw new Error(`Incompatible video codec for RKMPP: ${this.config.targetVideoCodec}`);
      }
    }
  }

  getBitrateOptions() {
    const bitrate = this.getMaxBitrateValue();
    if (bitrate > 0) {
      // -b:v specifies max bitrate, average bitrate is derived automatically...
      return ['-rc_mode', 'AVBR', '-b:v', `${bitrate}${this.getBitrateUnit()}`];
    }
    // use CRF value as QP value
    return ['-rc_mode', 'CQP', '-qp_init', String(this.config.crf)];
  }
}

export class RkmppHwDecodeConfig extends RkmppSwDecodeConfig {
  getBaseInputOptions() {
    return ['-hwaccel', 'rkmpp', '-hwaccel_output_format', 'drm_prime', '-afbc', 'rga', '-display_rotation', '0'];
  }

  getScaleFilters(videoStream: VideoStreamInfo) {
    const options = [...this.getScaleOptions(videoStream), ...this.getTranspose(videoStream, 'transpose')];
    if (this.shouldToneMap(videoStream)) {
      options.push('format=p010');
    }
    return options.length > 0 ? [`vpp_rkrga=${options.join(':')}:afbc=1:async_depth=4`] : [];
  }

  getToneMapping(videoStream: VideoStreamInfo): string[] {
    if (!this.shouldToneMap(videoStream)) {
      return [];
    }

    if (!this.interfaces.mali) {
      // CPU tone mapping only works on RK3588, which supports 10-bit output
      return ['hwdownload', 'format=p010', ...super.getToneMapping(videoStream), 'hwupload'];
    }

    return [
      'hwmap=derive_device=opencl:mode=read',
      this.getHwToneMapping('opencl'),
      'hwmap=derive_device=rkmpp:mode=write:reverse=1',
      'format=drm_prime',
    ];
  }
}
