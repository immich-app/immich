import { emptyMapStyleUrl } from '#test/common/helpers.ts';
import type { ResponseOf } from '#test/common/types.ts';
import type { ImmichBackupStatusDto, IntegrationsResponseDto } from '@futo-org/backups-orchestrator-ui/sdk';
import {
  AudioCodec,
  CQMode,
  Colorspace,
  GeocoderPlaceSearch,
  GeocoderPreset,
  GeocoderUpdates,
  ImageEffort,
  ImageFormat,
  LogLevel,
  OAuthTokenEndpointAuthMethod,
  ReleaseChannel,
  ToneMapping,
  TranscodeHWAccel,
  TranscodePolicy,
  VideoCodec,
  VideoContainer,
} from '@immich/sdk';

const serverConfig = (overrides: Partial<ResponseOf<'getServerConfig'>> = {}): ResponseOf<'getServerConfig'> => ({
  loginPageMessage: '',
  trashDays: 30,
  userDeleteDelay: 7,
  oauthButtonText: 'Login with OAuth',
  isInitialized: true,
  isOnboarded: true,
  externalDomain: '',
  publicUsers: true,
  mapDarkStyleUrl: 'https://tiles.immich.cloud/v1/style/dark.json',
  mapLightStyleUrl: 'https://tiles.immich.cloud/v1/style/light.json',
  maintenanceMode: false,
  minFaces: 3,
  ...overrides,
});

const publicConfig = (overrides: Partial<ResponseOf<'getPublicConfig'>> = {}): ResponseOf<'getPublicConfig'> => ({
  ffmpeg: { realtime: { enabled: false } },
  map: {
    enabled: true,
    lightStyle: emptyMapStyleUrl,
    darkStyle: emptyMapStyleUrl,
  },
  oauth: { autoLaunch: false, buttonText: 'Login with OAuth', enabled: false },
  passkey: { enabled: true },
  passwordLogin: { enabled: true },
  server: { loginPageMessage: '' },
  ...overrides,
});

const userConfig = (overrides: Partial<ResponseOf<'getUserConfig'>> = {}): ResponseOf<'getUserConfig'> => ({
  ffmpeg: {
    realtime: { enabled: false, videoCodecs: [VideoCodec.H264, VideoCodec.Hevc], resolutions: [480, 720, 1080] },
  },
  machineLearning: {
    enabled: false,
    clip: { enabled: true },
    duplicateDetection: { enabled: true },
    facialRecognition: { enabled: true, minFaces: 3 },
    ocr: { enabled: true },
  },
  map: {
    enabled: true,
    lightStyle: 'https://tiles.immich.cloud/v1/style/light.json',
    darkStyle: 'https://tiles.immich.cloud/v1/style/dark.json',
  },
  reverseGeocoding: { enabled: true },
  oauth: { autoLaunch: false, buttonText: 'Login with OAuth', enabled: false, accountManagementUrl: '' },
  passkey: { enabled: true },
  passwordLogin: { enabled: true },
  image: { thumbnail: { size: 250 }, preview: { size: 1440 }, fullsize: { enabled: false } },
  trash: { enabled: true, days: 30 },
  notifications: { smtp: { enabled: false }, apprise: { enabled: false } },
  server: { externalDomain: '', loginPageMessage: '', publicUsers: true },
  user: { deleteDelay: 7 },
  ...overrides,
});

const notifications = (): ResponseOf<'getNotifications'> => [];

const serverFeatures = (overrides: Partial<ResponseOf<'getServerFeatures'>> = {}): ResponseOf<'getServerFeatures'> => ({
  smartSearch: false,
  facialRecognition: false,
  duplicateDetection: false,
  map: true,
  reverseGeocoding: true,
  importFaces: false,
  sidecar: true,
  search: true,
  trash: true,
  oauth: false,
  oauthAutoLaunch: false,
  ocr: false,
  passwordLogin: true,
  configFile: false,
  email: false,
  realtimeTranscoding: false,
  ...overrides,
});

const backups = (): ResponseOf<'listDatabaseBackups'> => ({ backups: [] });

const storageTemplateOptions = (): ResponseOf<'getAdminStorageTemplateOptions'> => ({
  secondOptions: ['s', 'ss', 'SSS'],
  minuteOptions: ['m', 'mm'],
  dayOptions: ['d', 'dd'],
  weekOptions: ['W', 'WW'],
  hourOptions: ['h', 'hh', 'H', 'HH'],
  yearOptions: ['y', 'yy'],
  monthOptions: ['M', 'MM', 'MMM', 'MMMM'],
  presets: [
    { template: '{{y}}/{{y}}-{{MM}}-{{dd}}/{{filename}}', preview: '2022/2022-02-03/IMAGE_56437' },
    { template: '{{y}}/{{MM}}/{{dd}}/{{filename}}', preview: '2022/02/03/IMAGE_56437' },
    { template: '{{y}}/{{MMMM}}/{{filename}}', preview: '2022/February/IMAGE_56437' },
    { template: '{{album}}/{{filename}}', preview: 'Album Name/IMAGE_56437' },
  ],
});

const geocoderSelection = {
  region: 'planet',
  mode: 'admin-minimal',
  quality: 'simplified',
  poiTier: 'none',
  water: 'none',
  names: 'en',
};

const geocoderStatus = (): ResponseOf<'getGeocoderStatus'> => ({
  enabled: false,
  desiredPreset: GeocoderPreset.Cities,
  desiredSelection: null,
  serving: null,
  networkFilesystem: false,
  unsafeLocks: false,
  placeSearch: GeocoderPlaceSearch.Unavailable,
  credits: [],
});

const geocoderPresets = (): ResponseOf<'getGeocoderPresets'> => ({
  catalogDate: null,
  seedDate: '2026-12-02',
  freeBytes: null,
  presets: Object.values(GeocoderPreset).map((preset) =>
    preset === GeocoderPreset.Cities
      ? {
          preset,
          available: true,
          bundled: true,
          selection: geocoderSelection,
          downloadBytes: null,
          diskBytes: 201 * 1024 ** 2,
          updateBytes: null,
          updateBytesPending: false,
          updateSeconds: null,
          nightlyBytes: null,
          custom: false,
        }
      : {
          preset,
          available: false,
          bundled: false,
          selection: null,
          downloadBytes: null,
          diskBytes: null,
          updateBytes: null,
          updateBytesPending: false,
          updateSeconds: null,
          nightlyBytes: null,
          custom: false,
        },
  ),
  axes: { region: [], mode: [], quality: [], poiTier: [], water: [], names: [] },
  constraints: [],
});

const aboutInfo = (overrides: Partial<ResponseOf<'getAboutInfo'>> = {}): ResponseOf<'getAboutInfo'> => ({
  version: 'v2.2.3',
  versionUrl: 'https://github.com/immich-app/immich/releases/tag/v2.2.3',
  licensed: false,
  build: '1234567890',
  buildUrl: 'https://github.com/immich-app/immich/actions/runs/1234567890',
  buildImage: 'test',
  buildImageUrl: 'https://github.com/immich-app/immich/pkgs/container/immich-server',
  repository: 'immich-app/immich',
  repositoryUrl: 'https://github.com/immich-app/immich',
  sourceRef: 'test',
  sourceCommit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  sourceUrl: 'https://github.com/immich-app/immich/commit/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  nodejs: 'v22.18.0',
  exiftool: '13.41',
  ffmpeg: '7.1.1-6',
  libvips: '8.17.2',
  imagemagick: '7.1.2-2',
  ...overrides,
});

const mediaTypes = (
  overrides: Partial<ResponseOf<'getSupportedMediaTypes'>> = {},
): ResponseOf<'getSupportedMediaTypes'> => ({
  video: ['.mov', '.mp4', '.webm', '.mkv'],
  image: ['.jpeg', '.jpg', '.png', '.webp', '.heic', '.gif', '.svg'],
  sidecar: ['.xmp'],
  ...overrides,
});

const storage = (overrides: Partial<ResponseOf<'getStorage'>> = {}): ResponseOf<'getStorage'> => ({
  diskSize: '100.0 GiB',
  diskUse: '74.4 GiB',
  diskAvailable: '25.6 GiB',
  diskSizeRaw: 107_374_182_400,
  diskUseRaw: 79_891_660_800,
  diskAvailableRaw: 27_482_521_600,
  diskUsagePercentage: 74.4,
  ...overrides,
});

const versionHistory = (): ResponseOf<'getVersionHistory'> => [
  {
    id: 'd1fbeadc-cb4f-4db3-8d19-8c6a921d5d8e',
    createdAt: '2025-11-15T20:14:01.935Z',
    version: '2.2.3',
  },
];

const adminConfig = (overrides: Partial<ResponseOf<'getAdminConfig'>> = {}): ResponseOf<'getAdminConfig'> => ({
  backup: { database: { enabled: true, cronExpression: '0 02 * * *', keepLastAmount: 14 } },
  ffmpeg: {
    crf: 23,
    threads: 0,
    preset: 'ultrafast',
    targetVideoCodec: VideoCodec.H264,
    acceptedVideoCodecs: [VideoCodec.H264],
    targetAudioCodec: AudioCodec.Aac,
    acceptedAudioCodecs: [AudioCodec.Aac, AudioCodec.Mp3, AudioCodec.Opus],
    acceptedContainers: [VideoContainer.Mov, VideoContainer.Ogg, VideoContainer.Webm],
    targetResolution: '720',
    maxBitrate: '0',
    bframes: -1,
    refs: 0,
    gopSize: 0,
    temporalAQ: false,
    cqMode: CQMode.Auto,
    twoPass: false,
    preferredHwDevice: 'auto',
    transcode: TranscodePolicy.Required,
    tonemap: ToneMapping.Hable,
    accel: TranscodeHWAccel.Disabled,
    accelDecode: true,
    realtime: { enabled: false, videoCodecs: [VideoCodec.H264, VideoCodec.Hevc], resolutions: [480, 720, 1080] },
  },
  integrityChecks: {
    missingFiles: { enabled: true, cronExpression: '0 03 * * *' },
    untrackedFiles: { enabled: true, cronExpression: '0 03 * * *' },
    checksumFiles: { enabled: true, cronExpression: '0 03 * * *', timeLimit: 3_600_000, percentageLimit: 1 },
  },
  job: {
    thumbnailGeneration: { concurrency: 3 },
    geocoding: { concurrency: 1 },
    metadataExtraction: { concurrency: 5 },
    videoConversion: { concurrency: 1 },
    faceDetection: { concurrency: 2 },
    smartSearch: { concurrency: 2 },
    backgroundTask: { concurrency: 5 },
    migration: { concurrency: 5 },
    search: { concurrency: 5 },
    sidecar: { concurrency: 5 },
    library: { concurrency: 5 },
    notifications: { concurrency: 5 },
    ocr: { concurrency: 1 },
    workflow: { concurrency: 5 },
    editor: { concurrency: 2 },
    integrityCheck: { concurrency: 1 },
  },
  logging: { enabled: true, level: LogLevel.Log },
  machineLearning: {
    enabled: false,
    urls: ['http://immich-machine-learning:3003'],
    availabilityChecks: { enabled: true, timeout: 2000, interval: 30_000 },
    clip: { enabled: true, modelName: 'ViT-B-32__openai' },
    duplicateDetection: { enabled: true, maxDistance: 0.01 },
    facialRecognition: { enabled: true, modelName: 'buffalo_l', minScore: 0.7, maxDistance: 0.5, minFaces: 3 },
    ocr: {
      enabled: true,
      modelName: 'PP-OCRv5_mobile',
      minDetectionScore: 0.5,
      minRecognitionScore: 0.8,
      maxResolution: 736,
    },
  },
  map: {
    enabled: true,
    lightStyle: 'https://tiles.immich.cloud/v1/style/light.json',
    darkStyle: 'https://tiles.immich.cloud/v1/style/dark.json',
  },
  reverseGeocoding: {
    enabled: true,
    geocoder: {
      preset: GeocoderPreset.Cities,
      updates: GeocoderUpdates.Mirror,
      mirrorUrl: 'https://geoshenanigans-reverse-geocoding.t3.tigrisfiles.io/geocoder',
      customize: { region: null, mode: null, quality: null, poiTier: null, water: null, names: null },
    },
  },
  metadata: { faces: { import: false } },
  oauth: {
    autoLaunch: false,
    autoRegister: true,
    buttonText: 'Login with OAuth',
    clientId: '',
    clientSecret: '',
    defaultStorageQuota: null,
    enabled: false,
    issuerUrl: '',
    accountManagementUrl: '',
    endSessionEndpoint: '',
    mobileOverrideEnabled: false,
    mobileRedirectUri: '',
    prompt: '',
    scope: 'openid email profile',
    signingAlgorithm: 'RS256',
    profileSigningAlgorithm: 'none',
    storageLabelClaim: 'preferred_username',
    storageQuotaClaim: 'immich_quota',
    roleClaim: 'immich_role',
    tokenEndpointAuthMethod: OAuthTokenEndpointAuthMethod.ClientSecretPost,
    timeout: 30_000,
    allowInsecureRequests: false,
  },
  passkey: { enabled: true, domain: null, additionalDomains: [] },
  passwordLogin: { enabled: true },
  storageTemplate: {
    enabled: false,
    hashVerificationEnabled: true,
    template: '{{y}}/{{y}}-{{MM}}-{{dd}}/{{filename}}',
  },
  image: {
    thumbnail: { format: ImageFormat.Webp, size: 250, quality: 80, progressive: false, effort: ImageEffort.Medium },
    preview: { format: ImageFormat.Jpeg, size: 1440, quality: 80, progressive: false, effort: ImageEffort.Medium },
    colorspace: Colorspace.P3,
    extractEmbedded: false,
    fullsize: { enabled: false, format: ImageFormat.Jpeg, quality: 80, progressive: false, effort: ImageEffort.Medium },
  },
  newVersionCheck: { enabled: true, channel: ReleaseChannel.Stable },
  nightlyTasks: {
    startTime: '00:00',
    databaseCleanup: true,
    generateMemories: true,
    syncQuotaUsage: true,
    missingThumbnails: true,
    geocoderUpdate: true,
    clusterNewFaces: true,
  },
  trash: { enabled: true, days: 30 },
  theme: { customCss: '' },
  library: { scan: { enabled: true, cronExpression: '0 0 * * *' }, watch: { enabled: false } },
  server: { externalDomain: '', loginPageMessage: '', publicUsers: true },
  notifications: {
    smtp: {
      enabled: false,
      from: '',
      replyTo: '',
      transport: { ignoreCert: false, host: '', port: 587, secure: false, username: '', password: '' },
    },
    apprise: { enabled: false, url: '', configId: '', username: '', password: '', timeout: 20 },
  },
  templates: { email: { welcomeTemplate: '', albumInviteTemplate: '', albumUpdateTemplate: '' } },
  user: { deleteDelay: 7 },
  ...overrides,
});

const serverVersion = (): ResponseOf<'getServerVersion'> => ({
  major: 2,
  minor: 2,
  patch: 3,
  prerelease: null,
  featureLevel: 1,
});

const queues = (): ResponseOf<'getQueuesLegacy'> => ({
  backgroundTask: idleQueue(),
  backupDatabase: idleQueue(),
  geocoding: idleQueue(),
  geocoderDataset: idleQueue(),
  duplicateDetection: idleQueue(),
  editor: idleQueue(),
  faceDetection: idleQueue(),
  facialRecognition: idleQueue(),
  integrityCheck: idleQueue(),
  library: idleQueue(),
  metadataExtraction: idleQueue(),
  migration: idleQueue(),
  notifications: idleQueue(),
  ocr: idleQueue(),
  search: idleQueue(),
  sidecar: idleQueue(),
  smartSearch: idleQueue(),
  storageTemplateMigration: idleQueue(),
  thumbnailGeneration: idleQueue(),
  videoConversion: idleQueue(),
  workflow: idleQueue(),
});

const idleQueue = () => ({
  jobCounts: { active: 0, completed: 0, delayed: 0, failed: 0, paused: 0, waiting: 0 },
  queueStatus: { isActive: false, isPaused: false },
});

const integrityReport = (): ResponseOf<'getIntegrityReportSummary'> => ({
  checksum_mismatch: 0,
  missing_file: 0,
  untracked_file: 0,
});

const futoBackupsIntegrations = (): IntegrationsResponseDto => ({});

const futoBackupsStatus = (): ImmichBackupStatusDto => ({ resticAvailable: true });

export const payload = {
  geocoderPresets,
  geocoderStatus,
  serverConfig,
  publicConfig,
  userConfig,
  serverFeatures,
  aboutInfo,
  storage,
  versionHistory,
  mediaTypes,
  adminConfig,
  serverVersion,
  queues,
  notifications,
  backups,
  storageTemplateOptions,
  integrityReport,
  futoBackupsIntegrations,
  futoBackupsStatus,
};
