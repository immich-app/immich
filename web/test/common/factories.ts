import { SeededRandom } from '#test/common/helpers.ts';
import {
  AlbumUserRole,
  AssetEditAction,
  AssetOrder,
  AssetTypeEnum,
  AssetVisibility,
  GeocodeLandmarkSource,
  GeocoderPreset,
  IntegrityReport,
  MemoryType,
  PersonUpdateStrategy,
  ReactionType,
  SharedLinkType,
  UserAvatarColor,
  UserStatus,
  WorkflowResult,
  WorkflowTrigger,
  WorkflowType,
  type ActivityResponseDto,
  type AlbumResponseDto,
  type AlbumUserResponseDto,
  type ApiKeyResponseDto,
  type AssetEditActionItemResponseDto,
  type AssetFaceResponseDto,
  type AssetLocationDto,
  type AssetOcrResponseDto,
  type AssetResponseDto,
  type AuthStatusResponseDto,
  type ClusterGroupRequestResponseDto,
  type IntegrityReportResponseDto,
  type LibraryResponseDto,
  type MemoryResponseDto,
  type PartnerResponseDto,
  type PasskeyResponseDto,
  type PersonResponseDto,
  type PluginMethodResponseDto,
  type QueueResponseDto,
  type QueueStatisticsDto,
  type SessionResponseDto,
  type SharedLinkResponseDto,
  type StackResponseDto,
  type TagResponseDto,
  type UserAdminResponseDto,
  type UserLicense,
  type UserPreferencesResponseDto,
  type UserResponseDto,
  type WorkflowLogEntryDto,
  type WorkflowResponseDto,
} from '@immich/sdk';
import { DateTime } from 'luxon';

export const adminUserId = '0d9a7a2e-0000-4000-8000-00000000ad01';

let assetIndex = 0;
let personIndex = 0;
let tagIndex = 0;
let pluginMethodIndex = 0;
const random = new SeededRandom(7);

const names = ['Alice Johnson', 'Bob Smith', 'Charlie Brown', 'Diana Prince', 'Eve Adams', 'Frank Castle'];
const preferences = (overrides: Partial<UserPreferencesResponseDto> = {}): UserPreferencesResponseDto => ({
  albums: { defaultAssetOrder: AssetOrder.Desc },
  cast: { gCastEnabled: false },
  download: { archiveSize: 4_294_967_296, includeEmbeddedVideos: false },
  emailNotifications: { albumInvite: true, albumUpdate: true, enabled: true },
  appriseNotifications: {
    albumInvite: true,
    albumUpdate: true,
    enabled: false,
    urls: [],
    useServerConfig: false,
    tag: '',
  },
  folders: { enabled: false, sidebarWeb: false },
  memories: { enabled: true, duration: 5, sidebarWeb: false },
  people: { enabled: true, sidebarWeb: false, updateStrategy: PersonUpdateStrategy.Everyone },
  purchase: { hideBuyButtonUntil: '2100-02-12T00:00:00.000Z', showSupportBadge: false },
  ratings: { enabled: false },
  sharedLinks: { enabled: true, sidebarWeb: false },
  tags: { enabled: false, sidebarWeb: false },
  recentlyAdded: { sidebarWeb: false },
  ...overrides,
});
const memories = (assets: AssetResponseDto[], years: MemoryYearSpec[], seed = 42): MemoryResponseDto[] => {
  const rng = new SeededRandom(seed);
  const used = new Set<string>();
  const memories: MemoryResponseDto[] = [];

  for (const { year, assetCount } of years) {
    const candidates = assets.filter(
      (asset) => DateTime.fromISO(asset.fileCreatedAt, { zone: 'utc' }).year === year && !used.has(asset.id),
    );
    if (candidates.length === 0) {
      continue;
    }
    const selected = rng
      .pickMany(candidates, Math.min(assetCount, candidates.length))
      .sort((a, b) => b.fileCreatedAt.localeCompare(a.fileCreatedAt));
    for (const asset of selected) {
      used.add(asset.id);
    }
    memories.push(memory({ assets: selected, data: { year }, memoryAt: DateTime.utc().set({ year }).toISO()! }));
  }

  return memories.sort((a, b) => b.memoryAt.localeCompare(a.memoryAt));
};

export const validThumbhash = '1QcSHQRnh493V4dIh4eXh1h4kJUI';
export const editedThumbhash = '3OcRJYB4d3h/iIeHeEh3eIhw+j3A';

const asset = (overrides: Partial<AssetResponseDto> = {}): AssetResponseDto => {
  const index = assetIndex++;
  const width = overrides.width ?? random.nextInt(800, 4001);
  const height = overrides.height ?? random.nextInt(600, 3001);
  const fileCreatedAt = overrides.fileCreatedAt ?? pastDate(1000);
  const isVideo = overrides.type === AssetTypeEnum.Video;
  const originalFileName =
    overrides.originalFileName ?? `IMG_${String(index).padStart(4, '0')}.${isVideo ? 'mp4' : 'jpg'}`;

  return {
    id: crypto.randomUUID(),
    ownerId: adminUserId,
    libraryId: null,
    type: AssetTypeEnum.Image,
    originalPath: `/photos/${originalFileName}`,
    originalFileName,
    originalMimeType: isVideo ? 'video/mp4' : 'image/jpeg',
    thumbhash: validThumbhash,
    checksum: alphanumeric(28),
    createdAt: fileCreatedAt,
    updatedAt: fileCreatedAt,
    fileCreatedAt,
    fileModifiedAt: fileCreatedAt,
    localDateTime: fileCreatedAt,
    isFavorite: false,
    isArchived: false,
    isTrashed: false,
    isOffline: false,
    isEdited: false,
    hasMetadata: true,
    duration: null,
    visibility: AssetVisibility.Timeline,
    width,
    height,
    livePhotoVideoId: null,
    duplicateId: null,
    stack: null,
    people: [],
    tags: [],
    ...overrides,
    exifInfo: {
      make: 'Canon',
      model: 'EOS R5',
      exifImageWidth: width,
      exifImageHeight: height,
      fileSizeInByte: random.nextInt(100_000, 10_000_001),
      orientation: '1',
      dateTimeOriginal: fileCreatedAt,
      modifyDate: fileCreatedAt,
      timeZone: 'UTC',
      lensModel: 'RF24-70mm F2.8 L IS USM',
      fNumber: 2.8,
      focalLength: 50,
      iso: 100,
      exposureTime: '1/250',
      latitude: null,
      longitude: null,
      city: null,
      state: null,
      country: null,
      description: '',
      projectionType: null,
      rating: null,
      ...overrides.exifInfo,
    },
  };
};

const location = (overrides: Partial<AssetLocationDto> = {}): AssetLocationDto => ({
  answer: {
    licence: 'Data © OpenStreetMap contributors, ODbL 1.0. https://osm.org/copyright',
    displayName: 'Eiffel Tower, 5, Avenue Anatole France, Gros-Caillou, Paris, Île-de-France, 75007, France',
    address: {
      landmark: 'Eiffel Tower',
      houseNumber: '5',
      road: 'Avenue Anatole France',
      suburb: 'Gros-Caillou',
      city: 'Paris',
      state: 'Île-de-France',
      postcode: '75007',
      country: 'France',
      countryCode: 'fr',
    },
  },
  countryCode: 'FR',
  landmark: 'Eiffel Tower',
  landmarkSource: GeocodeLandmarkSource.Poi,
  preset: GeocoderPreset.Streets,
  datasetBuild: '2026-12-01',
  datasetVersion: 2,
  ...overrides,
});

const alphanumeric = (length: number) =>
  Array.from({ length }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[random.nextInt(0, 36)]).join('');

const pastDate = (maxDaysAgo: number) =>
  new Date(Date.UTC(2025, 9, 29) - random.nextInt(1, maxDaysAgo) * 86_400_000).toISOString();

const stack = (overrides: Partial<StackResponseDto> & Pick<StackResponseDto, 'assets'>): StackResponseDto => ({
  id: crypto.randomUUID(),
  primaryAssetId: overrides.assets[0].id,
  ...overrides,
});

const memory = (overrides: Partial<MemoryResponseDto> = {}): MemoryResponseDto => {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    ownerId: adminUserId,
    type: MemoryType.OnThisDay,
    data: { year: 2024 },
    memoryAt: now,
    createdAt: now,
    updatedAt: now,
    isSaved: false,
    assets: [],
    ...overrides,
  };
};

type AlbumMembers = { owner: UserResponseDto; editors?: UserResponseDto[]; viewers?: UserResponseDto[] };

const albumUsers = ({ owner, editors = [], viewers = [] }: AlbumMembers): AlbumUserResponseDto[] => [
  { role: AlbumUserRole.Owner, user: owner },
  ...editors.map((member) => ({ role: AlbumUserRole.Editor, user: member })),
  ...viewers.map((member) => ({ role: AlbumUserRole.Viewer, user: member })),
];

const album = ({
  albumUsers: members = albumUsers({ owner: user({ id: adminUserId }) }),
  ...overrides
}: Partial<AlbumResponseDto> = {}): AlbumResponseDto => {
  const createdAt = pastDate(365);
  return {
    id: crypto.randomUUID(),
    albumName: 'Test Album',
    description: '',
    albumThumbnailAssetId: null,
    albumUsers: members,
    assetCount: 0,
    createdAt,
    updatedAt: createdAt,
    hasSharedLink: false,
    isActivityEnabled: true,
    isPinned: false,
    shared: members.length > 1,
    order: AssetOrder.Desc,
    ...overrides,
  };
};

const user = (overrides: Partial<UserAdminResponseDto> = {}): UserAdminResponseDto => {
  const createdAt = pastDate(730);
  return {
    id: crypto.randomUUID(),
    clusterGroupId: crypto.randomUUID(),
    email: 'admin@immich.cloud',
    name: 'Immich Admin',
    profileImagePath: '',
    avatarColor: UserAvatarColor.Primary,
    isAdmin: true,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
    oauthId: '',
    quotaUsageInBytes: 20_849_000_159,
    quotaSizeInBytes: null,
    shouldChangePassword: false,
    status: UserStatus.Active,
    storageLabel: 'admin',
    license: null,
    profileChangedAt: createdAt,
    ...overrides,
  };
};

const activity = (
  overrides: Partial<ActivityResponseDto> & Pick<ActivityResponseDto, 'user'>,
): ActivityResponseDto => ({
  id: crypto.randomUUID(),
  assetId: null,
  type: ReactionType.Comment,
  comment: 'A comment',
  createdAt: new Date().toISOString(),
  ...overrides,
});

const person = (overrides: Partial<PersonResponseDto> = {}): PersonResponseDto => {
  const id = overrides.id ?? crypto.randomUUID();
  return {
    id,
    name: names[personIndex++ % names.length],
    birthDate: null,
    isHidden: false,
    isFavorite: false,
    thumbnailPath: `/upload/thumbs/${id}.jpeg`,
    updatedAt: '2025-01-01T00:00:00.000Z',
    otherPeople: [],
    sharedBy: [],
    sharedWith: [],
    ...overrides,
  };
};

const personAsset = (person: PersonResponseDto, overrides: Partial<AssetResponseDto> = {}) =>
  asset({ people: [person], ...overrides });

const ocr = (overrides: Partial<AssetOcrResponseDto> & Pick<AssetOcrResponseDto, 'assetId'>): AssetOcrResponseDto => ({
  id: crypto.randomUUID(),
  text: 'Sample text',
  boxScore: 0.95,
  textScore: 0.9,
  x1: 0.1,
  y1: 0.1,
  x2: 0.4,
  y2: 0.1,
  x3: 0.4,
  y3: 0.15,
  x4: 0.1,
  y4: 0.15,
  ...overrides,
});

const tag = (overrides: Partial<TagResponseDto> = {}): TagResponseDto => {
  const now = new Date().toISOString();
  const name = overrides.name ?? `tag-${tagIndex++}`;
  return {
    id: crypto.randomUUID(),
    name,
    value: name,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
};

const face = (overrides: Partial<AssetFaceResponseDto> = {}): AssetFaceResponseDto => ({
  id: crypto.randomUUID(),
  imageWidth: 4000,
  imageHeight: 3000,
  boundingBoxX1: 1000,
  boundingBoxY1: 800,
  boundingBoxX2: 1600,
  boundingBoxY2: 1500,
  person: null,
  ...overrides,
});

const library = (overrides: Partial<LibraryResponseDto> = {}): LibraryResponseDto => {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: 'Library',
    ownerId: adminUserId,
    assetCount: 0,
    importPaths: [],
    exclusionPatterns: [],
    createdAt: now,
    updatedAt: now,
    refreshedAt: null,
    ...overrides,
  };
};

const apiKey = (overrides: Partial<ApiKeyResponseDto> = {}): ApiKeyResponseDto => {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), name: 'API Key', permissions: [], createdAt: now, updatedAt: now, ...overrides };
};

const session = (overrides: Partial<SessionResponseDto> = {}): SessionResponseDto => {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    appVersion: '3.0.0',
    deviceOS: 'Android',
    deviceType: 'Mobile',
    current: false,
    isPendingSyncReset: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
};

const passkey = (overrides: Partial<PasskeyResponseDto> = {}): PasskeyResponseDto => {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), name: 'Passkey', createdAt: now, updatedAt: now, usedAt: now, ...overrides };
};

const workflow = (overrides: Partial<WorkflowResponseDto> = {}): WorkflowResponseDto => {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: 'Workflow',
    description: null,
    enabled: true,
    logging: false,
    trigger: WorkflowTrigger.AssetCreate,
    steps: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
};

const workflowLog = (overrides: Partial<WorkflowLogEntryDto> = {}): WorkflowLogEntryDto => ({
  id: crypto.randomUUID(),
  at: new Date().toISOString(),
  result: WorkflowResult.Completed,
  ...overrides,
});

const pluginMethod = (overrides: Partial<PluginMethodResponseDto> = {}): PluginMethodResponseDto => {
  const key = overrides.key ?? `plugin#method-${pluginMethodIndex++}`;
  return {
    key,
    name: key,
    title: key,
    description: '',
    hostFunctions: false,
    types: [WorkflowType.AssetV1],
    uiHints: [],
    ...overrides,
  };
};

const sharedLink = (overrides: Partial<SharedLinkResponseDto> = {}): SharedLinkResponseDto => ({
  id: crypto.randomUUID(),
  key: alphanumeric(64),
  slug: null,
  type: SharedLinkType.Individual,
  userId: adminUserId,
  description: null,
  password: null,
  expiresAt: null,
  allowDownload: true,
  allowUpload: false,
  showMetadata: true,
  assets: [],
  createdAt: new Date().toISOString(),
  ...overrides,
});

const queue = ({
  statistics,
  ...overrides
}: Partial<Omit<QueueResponseDto, 'statistics'>> &
  Pick<QueueResponseDto, 'name'> & { statistics?: Partial<QueueStatisticsDto> }): QueueResponseDto => ({
  isPaused: false,
  statistics: { active: 0, completed: 0, delayed: 0, failed: 0, paused: 0, waiting: 0, ...statistics },
  ...overrides,
});

const partner = (overrides: Partial<PartnerResponseDto> = {}): PartnerResponseDto => {
  const { id, name, email, avatarColor, profileImagePath, profileChangedAt } = user(overrides);
  return {
    id,
    name,
    email,
    avatarColor,
    profileImagePath,
    profileChangedAt,
    inTimeline: overrides.inTimeline ?? false,
  };
};

const clusterGroupRequest = (
  overrides: Partial<ClusterGroupRequestResponseDto> = {},
): ClusterGroupRequestResponseDto => ({
  id: crypto.randomUUID(),
  clusterGroupId: crypto.randomUUID(),
  userId: crypto.randomUUID(),
  createdAt: new Date().toISOString(),
  ...overrides,
});

const authStatus = (overrides: Partial<AuthStatusResponseDto> = {}): AuthStatusResponseDto => ({
  pinCode: false,
  password: true,
  isElevated: false,
  ...overrides,
});

const license = (overrides: Partial<UserLicense> = {}): UserLicense => ({
  licenseKey: `IMCL-${Array.from({ length: 8 }, () => alphanumeric(4).toUpperCase()).join('-')}`,
  activationKey: alphanumeric(64),
  activatedAt: new Date().toISOString(),
  ...overrides,
});

const assetEdit = (overrides: Partial<AssetEditActionItemResponseDto> = {}): AssetEditActionItemResponseDto => ({
  id: crypto.randomUUID(),
  action: AssetEditAction.Crop,
  parameters: { x: 0, y: 0, width: 1000, height: 750 },
  ...overrides,
});

type IntegrityReportItem = IntegrityReportResponseDto['items'][number];

const integrityReportItem = (overrides: Partial<IntegrityReportItem> = {}): IntegrityReportItem => {
  const id = overrides.id ?? crypto.randomUUID();
  return { id, path: `/data/library/${id}.jpg`, type: IntegrityReport.MissingFile, ...overrides };
};

export type MemoryYearSpec = { year: number; assetCount: number };

const many = <T>(count: number, build: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => build(index));

export type MonthDistribution = 'empty' | 'sparse' | 'medium' | 'dense' | 'very-dense';

export type DayPattern =
  | 'single-day'
  | 'consecutive-large'
  | 'consecutive-small'
  | 'alternating'
  | 'sparse-scattered'
  | 'start-heavy'
  | 'end-heavy'
  | 'mid-heavy';

export type MonthSpec = { year: number; month: number; distribution: MonthDistribution; pattern: DayPattern };

export type TimelineConfig = { ownerId?: string; months?: MonthSpec[]; years?: number; seed?: number };

type DayCount = { day: number; count: number };

const monthAssetCount: Record<MonthDistribution, (rng: SeededRandom) => number> = {
  empty: () => 0,
  sparse: (rng) => rng.nextInt(3, 9),
  medium: (rng) => rng.nextInt(15, 31),
  dense: (rng) => rng.nextInt(50, 81),
  'very-dense': (rng) => rng.nextInt(80, 151),
};

const aspectRatios: Array<[ratio: number, weight: number]> = [
  [4 / 3, 0.35],
  [3 / 2, 0.25],
  [16 / 9, 0.2],
  [2 / 3, 0.1],
  [1, 0.09],
  [3, 0.01],
];

const spread = (startDay: number, numDays: number, total: number): DayCount[] => {
  const perDay = Math.floor(total / numDays);
  return Array.from({ length: numDays }, (_, index) => ({
    day: startDay + index,
    count: index === numDays - 1 ? total - perDay * (numDays - 1) : perDay,
  }));
};

const randomDays = (daysInMonth: number, numDays: number, rng: SeededRandom) => {
  const days = new Set<number>();
  for (let attempt = 0; days.size < numDays && attempt < numDays * 10; attempt++) {
    days.add(rng.nextInt(1, daysInMonth + 1));
  }
  for (let day = 1; days.size < numDays; day++) {
    days.add(day);
  }
  return [...days].sort((a, b) => b - a);
};

const dayPatterns: Record<DayPattern, (daysInMonth: number, total: number, rng: SeededRandom) => DayCount[]> = {
  'single-day': (daysInMonth, total) => [{ day: Math.floor(daysInMonth / 2), count: total }],

  'consecutive-large': (daysInMonth, total, rng) => {
    const numDays = Math.max(1, Math.min(5, Math.floor(total / 15)));
    return spread(rng.nextInt(1, daysInMonth - numDays + 2), numDays, total);
  },

  'consecutive-small': (daysInMonth, total, rng) => {
    const numDays = Math.min(total, Math.floor(daysInMonth / 2));
    const startDay = rng.nextInt(1, daysInMonth - numDays + 2);
    const days: DayCount[] = [];
    let remaining = total;
    for (let index = 0; index < numDays && remaining > 0; index++) {
      const count = Math.min(rng.nextInt(1, 4), remaining);
      days.push({ day: startDay + index, count });
      remaining -= count;
    }
    return days;
  },

  alternating: (daysInMonth, total, rng) => {
    const days: DayCount[] = [];
    let remaining = total;
    let large = true;
    for (let day = 1; day <= daysInMonth && remaining > 0; day++) {
      const count = Math.min(large ? rng.nextInt(15, 26) : rng.nextInt(1, 4), remaining);
      days.push({ day, count });
      remaining -= count;
      large = !large;
    }
    return days;
  },

  'sparse-scattered': (daysInMonth, total, rng) => {
    const numDays = Math.max(1, Math.min(total, Math.floor(daysInMonth * 0.4)));
    const perDay = Math.floor(total / numDays);
    return randomDays(daysInMonth, numDays, rng).map((day, index) => ({
      day,
      count: perDay + (index === numDays - 1 ? total % numDays : 0),
    }));
  },

  'start-heavy': (daysInMonth, total) => {
    const firstWeek = Math.floor(total * 0.7);
    const rest = total - firstWeek;
    return [...spread(1, 7, firstWeek), ...(rest > 0 ? [{ day: Math.floor(daysInMonth / 2), count: rest }] : [])];
  },

  'end-heavy': (daysInMonth, total) => {
    const lastWeek = Math.floor(total * 0.7);
    const rest = total - lastWeek;
    return [...(rest > 0 ? [{ day: 2, count: rest }] : []), ...spread(daysInMonth - 6, 7, lastWeek)];
  },

  'mid-heavy': (daysInMonth, total) => {
    const middle = Math.floor(total * 0.7);
    const side = Math.floor((total - middle) / 2);
    const end = total - middle - side;
    return [
      ...(side > 0 ? [{ day: 2, count: side }] : []),
      ...spread(Math.floor(daysInMonth / 2) - 3, 7, middle),
      ...(end > 0 ? [{ day: daysInMonth - 1, count: end }] : []),
    ];
  },
};

const timeline = (config: TimelineConfig = {}): AssetResponseDto[] => {
  const rng = new SeededRandom(config.seed ?? 42);
  const ownerId = config.ownerId ?? adminUserId;
  const months = config.months ?? defaultMonths();
  const newestYear = Math.max(...months.map(({ year }) => year));
  return months
    .filter(({ year }) => config.years === undefined || year > newestYear - config.years)
    .flatMap((spec) => generateMonth(spec, ownerId, new SeededRandom(rng.nextInt(0, 1_000_000))))
    .sort((a, b) => b.fileCreatedAt.localeCompare(a.fileCreatedAt));
};

const generateMonth = ({ year, month, distribution, pattern }: MonthSpec, ownerId: string, rng: SeededRandom) => {
  const daysInMonth = DateTime.utc(year, month).daysInMonth!;
  const total = monthAssetCount[distribution](rng);
  if (total === 0) {
    return [];
  }
  const assets: AssetResponseDto[] = [];
  for (const { day, count } of dayPatterns[pattern](daysInMonth, total, rng)) {
    const start = DateTime.utc(year, month, Math.min(Math.max(day, 1), daysInMonth));
    for (let index = 0; index < count; index++) {
      assets.push(generateAsset(start.plus({ seconds: rng.nextInt(0, 86_400) }), ownerId, rng));
    }
  }
  return assets;
};

const generateAsset = (date: DateTime, ownerId: string, rng: SeededRandom): AssetResponseDto => {
  const iso = date.toISO()!;
  const isVideo = rng.next() < 0.15;
  const ratio = pickAspectRatio(rng);
  const width = ratio >= 1 ? 4000 : 3000;
  const height = Math.round(width / ratio);
  return asset({
    ownerId,
    type: isVideo ? AssetTypeEnum.Video : AssetTypeEnum.Image,
    duration: isVideo ? rng.nextInt(5, 300) * 1000 : null,
    width,
    height,
    fileCreatedAt: iso,
    isFavorite: rng.next() < 0.1,
  });
};

const pickAspectRatio = (rng: SeededRandom) => {
  const roll = rng.next();
  let cumulative = 0;
  for (const [ratio, weight] of aspectRatios) {
    cumulative += weight;
    if (roll < cumulative) {
      return ratio;
    }
  }
  return 16 / 9;
};

const defaultMonths = (): MonthSpec[] => {
  const months: MonthSpec[] = [
    { year: 2024, month: 12, distribution: 'very-dense', pattern: 'alternating' },
    { year: 2024, month: 11, distribution: 'dense', pattern: 'consecutive-large' },
    { year: 2024, month: 10, distribution: 'medium', pattern: 'mid-heavy' },
    { year: 2024, month: 9, distribution: 'sparse', pattern: 'consecutive-small' },
    { year: 2024, month: 8, distribution: 'empty', pattern: 'single-day' },
    { year: 2024, month: 7, distribution: 'dense', pattern: 'start-heavy' },
    { year: 2024, month: 6, distribution: 'medium', pattern: 'sparse-scattered' },
    { year: 2024, month: 5, distribution: 'sparse', pattern: 'single-day' },
    { year: 2024, month: 4, distribution: 'very-dense', pattern: 'consecutive-large' },
    { year: 2024, month: 3, distribution: 'empty', pattern: 'single-day' },
    { year: 2024, month: 2, distribution: 'medium', pattern: 'end-heavy' },
    { year: 2024, month: 1, distribution: 'dense', pattern: 'alternating' },
    { year: 2023, month: 12, distribution: 'very-dense', pattern: 'end-heavy' },
    { year: 2023, month: 11, distribution: 'sparse', pattern: 'consecutive-small' },
    { year: 2023, month: 10, distribution: 'empty', pattern: 'single-day' },
    { year: 2023, month: 9, distribution: 'medium', pattern: 'alternating' },
    { year: 2023, month: 8, distribution: 'dense', pattern: 'mid-heavy' },
    { year: 2023, month: 7, distribution: 'sparse', pattern: 'sparse-scattered' },
    { year: 2023, month: 6, distribution: 'medium', pattern: 'consecutive-large' },
    { year: 2023, month: 5, distribution: 'empty', pattern: 'single-day' },
    { year: 2023, month: 4, distribution: 'sparse', pattern: 'single-day' },
    { year: 2023, month: 3, distribution: 'dense', pattern: 'start-heavy' },
    { year: 2023, month: 2, distribution: 'medium', pattern: 'alternating' },
    { year: 2023, month: 1, distribution: 'very-dense', pattern: 'consecutive-large' },
  ];

  for (let year = 2022; year >= 2000; year--) {
    for (let month = 12; month >= 1; month--) {
      months.push({ year, month, distribution: 'medium', pattern: 'sparse-scattered' });
    }
  }

  return months;
};

export const factory = {
  activity,
  user,
  preferences,
  asset,
  location,
  album,
  albumUsers,
  memory,
  person,
  personAsset,
  stack,
  ocr,
  tag,
  sharedLink,
  workflow,
  workflowLog,
  face,
  library,
  apiKey,
  session,
  passkey,
  pluginMethod,
  queue,
  partner,
  clusterGroupRequest,
  authStatus,
  license,
  assetEdit,
  integrityReportItem,
  memories,
  timeline,
  many,
};
