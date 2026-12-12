import { legacyAdminOnboardingStepIds } from '#lib/constants.ts';
import type { MockData } from '#test/common/data.ts';
import { factory } from '#test/common/factories.ts';
import { fromBase64, minimalMp4, opaquePng, placeholderImage } from '#test/common/helpers.ts';
import type { Handlers } from '#test/common/types.ts';
import { AssetUploadAction, WorkflowTrigger, WorkflowType } from '@immich/sdk';

const notFound = { status: 404, json: { message: 'Not found', statusCode: 404 } };
const passwordRequired = { status: 401, json: { message: 'Password required', statusCode: 401 } };
const invalidPassword = { status: 401, json: { message: 'Invalid password', statusCode: 401 } };
const emptyZip = fromBase64('UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==');

const calendarHeatmap = ({ params = {} }: { params?: { $from?: string; to?: string } }) => ({
  json: { from: params.$from ?? '', to: params.to ?? '', series: [], totalCount: 0 },
});

export const createHandlers = (data: MockData): Handlers => {
  const media = (assetId: string) => {
    if (data.isBroken(assetId)) {
      return { status: 404 };
    }
    return { body: placeholderImage(data.getAsset(assetId), assetId), contentType: 'image/svg+xml' };
  };

  return {
    getServerConfig: () => ({ json: data.serverConfig }),
    getPublicConfig: () => ({ json: data.publicConfig }),
    getUserConfig: () => ({ json: data.userConfig }),
    getAdminConfig: () => ({ json: data.adminConfig }),
    getAdminConfigDefaults: () => ({ json: data.adminConfig }),
    getAdminConfigFields: () => ({ json: data.adminConfigFields }),
    updateAdminConfig: ({ body }) => ({ json: data.updateAdminConfig(body) }),
    getAdminStorageTemplateOptions: () => ({ json: data.storageTemplateOptions }),
    cancelGeocoderDownload: () => ({ status: 204 }),
    getGeocoderStatus: () => ({ json: data.geocoderStatus }),
    getGeocoderLegacyCount: () => ({ json: { count: data.legacyPhotoCount } }),
    getGeocoderPresets: () => ({ json: data.geocoderPresets }),
    createGeocodeRequest: ({ body }) => ({ status: 201, json: { requestId: body.requestId, queued: false } }),
    previewStorageTemplate: ({ body }) => ({ json: { preview: data.previewStorageTemplate(body.template) } }),
    sendTestEmailAdmin: () => ({ json: { messageId: 'test-message-id' } }),
    sendTestAppriseAdmin: () => ({ status: 204 }),
    getServerFeatures: () => ({ json: data.serverFeatures }),
    getAboutInfo: () => ({ json: data.aboutInfo }),
    getStorage: () => ({ json: data.storage }),
    getVersionHistory: () => ({ json: data.versionHistory }),
    getSupportedMediaTypes: () => ({ json: data.mediaTypes }),
    getMyUser: () => ({ json: data.user }),
    updateMyUser: ({ body }) => ({ json: data.updateMyUser(body) }),
    getServerLicense: () => {
      const license = data.getServerLicense();
      return license ? { json: license } : notFound;
    },
    setServerLicense: ({ body }) => ({ json: data.setServerLicense(body) }),
    deleteServerLicense: () => {
      data.deleteServerLicense();
      return { status: 204 };
    },
    setUserLicense: ({ body }) => ({ json: data.setUserLicense(body) }),
    deleteUserLicense: () => {
      data.deleteUserLicense();
      return { status: 204 };
    },
    getAssetStatistics: ({ params = {} }) => ({ json: data.assetStatistics(params) }),
    getAlbumStatistics: () => ({ json: data.albumStatistics() }),
    getMyCalendarHeatmap: calendarHeatmap,
    getMyPreferences: () => ({ json: data.getPreferences() }),
    updateMyPreferences: ({ body }) => ({ json: data.updatePreferences(body) }),
    getAuthStatus: () => ({ json: data.getAuthStatus() }),
    login: () => ({ status: 201, json: data.loginResponse() }),
    logout: () => ({ json: { successful: true, redirectUri: '/auth/login' } }),
    signUpAdmin: ({ body }) => ({ status: 201, json: data.signUpAdmin(body) }),
    changePassword: () => ({ json: data.changePassword() }),
    setupPinCode: () => {
      data.setAuthStatus({ pinCode: true });
      return { status: 204 };
    },
    changePinCode: () => ({ status: 204 }),
    resetPinCode: () => {
      data.setAuthStatus({ pinCode: false, isElevated: false });
      return { status: 204 };
    },
    unlockAuthSession: () => {
      data.setAuthStatus({ isElevated: true });
      return { status: 204 };
    },
    lockAuthSession: () => {
      data.setAuthStatus({ isElevated: false });
      return { status: 204 };
    },
    finishOAuth: () => ({ status: 201, json: data.loginResponse() }),
    linkOAuthAccount: () => ({ json: data.setOAuthId('oauth-user') }),
    unlinkOAuthAccount: () => ({ json: data.setOAuthId('') }),
    unlinkAllOAuthAccountsAdmin: () => ({ status: 204 }),
    searchUsers: () => ({ json: data.searchUsers() }),
    getPartners: ({ params }) => ({ json: data.partnerList(params.direction) }),
    createPartner: ({ body }) => {
      const partner = data.createPartner(body.sharedWithId);
      return partner ? { status: 201, json: partner } : notFound;
    },
    removePartner: ({ params }) => (data.removePartner(params.id) ? { status: 204 } : notFound),
    updatePartner: ({ params, body }) => {
      const partner = data.updatePartner(params.id, body.inTimeline);
      return partner ? { json: partner } : notFound;
    },
    getNotifications: () => ({ json: data.notifications }),
    getUserOnboarding: () => ({ json: { isOnboarded: data.isOnboarded } }),
    setUserOnboarding: ({ body }) => {
      data.isOnboarded = body.isOnboarded;
      return { json: body };
    },
    getMyAdminOnboarding: () => {
      const legacySteps = data.serverConfig.isOnboarded ? [] : legacyAdminOnboardingStepIds;
      return {
        json: {
          pendingSteps: [...legacySteps, ...data.adminOnboardingSteps].filter(
            (step) => !data.seenAdminOnboardingSteps.has(step),
          ),
        },
      };
    },
    updateMyAdminOnboarding: ({ body }) => {
      data.seenAdminOnboardingSteps.add(body.stepId);
      return { status: 204 };
    },
    updateAdminOnboarding: ({ body }) => {
      data.serverConfig.isOnboarded = body.isOnboarded;
      return { status: 204 };
    },
    deleteProfileImage: () => {
      data.user.profileImagePath = '';
      return { status: 204 };
    },
    createProfileImage: () => {
      Object.assign(data.user, { profileImagePath: '/profile/image.png', profileChangedAt: new Date().toISOString() });
      const { id: userId, profileImagePath, profileChangedAt } = data.user;
      return { status: 201, json: { userId, profileImagePath, profileChangedAt } };
    },
    getProfileImage: () => ({ body: opaquePng, contentType: 'image/png' }),
    searchUsersAdmin: ({ params = {} }) => ({ json: data.userList(params) }),
    createUserAdmin: ({ body }) => ({ status: 201, json: data.createUser(body) }),
    updateUserAdmin: ({ params, body }) => {
      const user = data.updateUser(params.id, body);
      return user ? { json: user } : notFound;
    },
    getUserStatisticsAdmin: () => ({ json: { images: 0, videos: 0, total: 0 } }),
    getUserSessionsAdmin: () => ({ json: [] }),
    getAllLibraries: () => ({ json: data.libraryList() }),
    getLibrary: ({ params }) => {
      const library = data.getLibrary(params.id);
      return library ? { json: library } : notFound;
    },
    getLibraryStatistics: ({ params }) => {
      const library = data.getLibrary(params.id);
      return library
        ? { json: { photos: library.assetCount, videos: 0, total: library.assetCount, usage: 0 } }
        : notFound;
    },
    updateLibrary: ({ params, body }) => {
      const library = data.updateLibrary(params.id, body);
      return library ? { json: library } : notFound;
    },
    deleteLibrary: ({ params }) => (data.deleteLibrary(params.id) ? { status: 204 } : notFound),
    getApiKeys: () => ({ json: data.apiKeyList() }),
    rotateApiKey: ({ params }) => {
      const rotated = data.rotateApiKey(params.id);
      return rotated ? { status: 201, json: rotated } : notFound;
    },
    deleteApiKey: ({ params }) => (data.deleteApiKey(params.id) ? { status: 204 } : notFound),
    getSessions: () => ({ json: data.sessionList() }),
    deleteSession: ({ params }) => (data.deleteSession(params.id) ? { status: 204 } : notFound),
    deleteAllSessions: () => {
      data.deleteOtherSessions();
      return { status: 204 };
    },
    searchPasskeys: () => ({ json: data.passkeyList() }),
    deletePasskey: ({ params }) => (data.deletePasskey(params.id) ? { status: 204 } : notFound),
    getUserCalendarHeatmapAdmin: calendarHeatmap,
    getUserPreferencesAdmin: () => ({ json: factory.preferences() }),
    getServerVersion: () => ({ json: data.serverVersion }),
    listDatabaseBackups: () => ({ json: data.backups }),
    deleteDatabaseBackup: ({ body }) => {
      data.deleteBackups(body.backups);
      return { status: 200 };
    },
    startDatabaseRestoreFlow: () => ({ status: 201 }),
    setMaintenanceMode: () => ({ status: 201 }),
    maintenanceLogin: ({ body }) => ({ status: 201, json: { username: body.token ? data.user.name : '' } }),
    getMaintenanceStatus: () => ({ json: data.getMaintenanceStatus() }),
    detectPriorInstall: () => ({ json: { storage: [] } }),
    getQueuesLegacy: () => ({ json: data.queues }),
    getIntegrityReportSummary: () => ({ json: data.getIntegrityReport() }),
    getIntegrityReport: ({ params }) => ({ json: data.integrityReportPage(params) }),
    deleteIntegrityReport: ({ params }) => (data.deleteIntegrityReportItem(params.id) ? { status: 200 } : notFound),
    getIntegrityReportFile: ({ params }) => {
      const item = data.getIntegrityReportItem(params.id);
      if (!item) {
        return notFound;
      }
      return {
        body: '',
        contentType: 'application/octet-stream',
        headers: { 'Content-Disposition': `attachment; filename="${item.path.split('/').at(-1)}"` },
      };
    },
    getIntegrityReportCsv: ({ params }) => ({
      body: 'id,type,path\n',
      contentType: 'text/csv',
      headers: { 'Content-Disposition': `attachment; filename="${params.$type}.csv"` },
    }),
    createJob: () => ({ status: 201 }),
    getQueues: () => ({ json: data.queueList() }),
    getQueue: ({ params }) => {
      const queue = data.getQueue(params.name);
      return queue ? { json: queue } : notFound;
    },
    getQueueJobs: () => ({ json: [] }),
    updateQueue: ({ params, body }) => {
      const queue = data.updateQueue(params.name, body);
      return queue ? { json: queue } : notFound;
    },
    emptyQueue: ({ params, body }) => (data.emptyQueue(params.name, body) ? { status: 204 } : notFound),
    runQueueCommandLegacy: ({ params, body }) => {
      const queue = data.runQueueCommand(params.name, body);
      return queue
        ? {
            json: {
              jobCounts: queue.statistics,
              queueStatus: { isActive: queue.statistics.active > 0, isPaused: queue.isPaused },
            },
          }
        : notFound;
    },

    getTimeBuckets: ({ params = {} }) => ({ json: data.timeBuckets(params) }),
    getTimeBucket: ({ params }) => ({ json: data.timeBucket(params.timeBucket, params) }),

    getAssetInfo: ({ params }) => {
      const asset = data.getAsset(params.id);
      return asset ? { json: data.assetForSharedLink(asset, params.key) } : notFound;
    },
    updateAsset: ({ params, body }) => {
      const asset = data.updateAsset(params.id, body);
      return asset ? { json: asset } : notFound;
    },
    updateAssets: ({ body }) => {
      data.updateAssets(body);
      return { status: 204 };
    },
    deleteAssets: ({ body }) => {
      data.deleteAssets(body.ids, body.force);
      return { status: 204 };
    },
    restoreAssets: ({ body }) => ({ json: { count: data.restoreAssets(body.ids) } }),
    emptyTrash: () => ({ json: { count: data.emptyTrash() } }),
    restoreTrash: () => ({ json: { count: data.restoreTrash() } }),
    getAssetOcr: ({ params }) => ({ json: data.getOcr(params.id) }),
    runAssetJobs: () => ({ status: 204 }),
    getAssetEdits: ({ params }) => (data.getAsset(params.id) ? { json: data.getAssetEdits(params.id) } : notFound),
    editAsset: ({ params, body }) => {
      const edits = data.editAsset(params.id, body);
      return edits ? { json: edits } : notFound;
    },
    removeAssetEdits: ({ params }) => (data.removeAssetEdits(params.id) ? { status: 204 } : notFound),
    checkBulkUpload: ({ body }) => ({
      json: { results: body.assets.map(({ id }) => ({ id, action: AssetUploadAction.Accept })) },
    }),
    getAssetDuplicates: () => ({ json: data.duplicateList() }),
    resolveDuplicates: ({ body }) => ({ json: data.resolveDuplicates(body) }),
    deleteDuplicates: ({ body }) => {
      data.deleteDuplicates(body.ids);
      return { status: 204 };
    },

    getActivities: ({ params }) => ({ json: data.activityList(params) }),
    getActivityStatistics: ({ params }) => ({ json: data.activityStatistics(params) }),
    createActivity: ({ body }) => ({ status: 201, json: data.createActivity(body) }),
    deleteActivity: ({ params }) => (data.deleteActivity(params.id) ? { status: 204 } : notFound),

    getAllTags: () => ({ json: data.tagList() }),
    getTagById: ({ params }) => {
      const tag = data.getTag(params.id);
      return tag ? { json: tag } : notFound;
    },
    upsertTags: ({ body }) => ({ json: data.upsertTags(body.tags) }),
    updateTag: ({ params, body }) => {
      const tag = data.updateTag(params.id, body);
      return tag ? { json: tag } : notFound;
    },
    deleteTag: ({ params }) => (data.deleteTag(params.id) ? { status: 204 } : notFound),
    bulkTagAssets: ({ body }) => ({ json: { count: data.tagAssets(body.assetIds, body.tagIds) } }),
    queryTagsForAssets: ({ body }) => ({
      json: data.tagList().flatMap((tag) => {
        const assetIds = body.assetIds.filter((id) => data.getAsset(id)?.tags?.some(({ id }) => id === tag.id));
        return assetIds.length > 0 ? { tagId: tag.id, assetIds } : [];
      }),
    }),
    bulkUntagAssets: ({ body }) => ({
      json: {
        count: new Set(
          body.tagIds.flatMap((id) =>
            data
              .untagAssets(id, body.assetIds)
              .filter(({ success }) => success)
              .map(({ id }) => id),
          ),
        ).size,
      },
    }),
    untagAssets: ({ params, body }) => ({ json: data.untagAssets(params.id, body.ids) }),
    getSearchSuggestions: ({ params }) => ({ json: data.searchSuggestions(params) as string[] }),

    createPerson: ({ body }) => ({ status: 201, json: data.createPerson(body) }),
    updatePeople: ({ body }) => ({ json: data.updatePeople(body.people) }),
    searchPerson: ({ params }) => ({ json: data.searchPeople(params) }),
    searchPlaces: ({ params }) => ({ json: data.searchPlaces(params.name) }),
    getPerson: ({ params }) => {
      const person = data.getPerson(params.id);
      return person ? { json: person } : notFound;
    },
    getPersonStatistics: ({ params }) => ({ json: data.personStatistics(params.id) }),
    getClusterGroupUsers: ({ params }) => ({ json: data.clusterGroupUsers(params.id) }),
    getClusterGroupRequests: () => ({ json: data.clusterGroupRequestList({ userId: data.user.id }) }),
    getClusterGroupRequestsForGroup: ({ params }) => ({
      json: data.clusterGroupRequestList({ clusterGroupId: params.id }),
    }),
    createClusterGroupRequest: ({ params, body }) => ({
      json: data.createClusterGroupRequest(params.id, body.userId),
    }),
    acceptClusterGroupRequest: ({ params }) => (data.acceptClusterGroupRequest(params.id) ? { status: 204 } : notFound),
    deleteClusterGroupRequest: ({ params }) => (data.deleteClusterGroupRequest(params.id) ? { status: 204 } : notFound),
    leaveClusterGroup: () => (data.leaveClusterGroup(data.user.id) ? { status: 204 } : notFound),
    clusterGroupRegeneratePeople: () => ({ status: 204 }),
    updatePerson: ({ params, body }) => {
      const person = data.updatePerson(params.id, body);
      return person ? { json: person } : notFound;
    },
    getFaces: ({ params }) => ({ json: data.getFaces(params.id) }),
    deleteFace: ({ params }) => (data.deleteFace(params.id) ? { status: 204 } : notFound),
    reassignFacesById: ({ params, body }) => {
      const person = data.reassignFace(body.id, params.id);
      return person ? { json: person } : notFound;
    },
    createFace: ({ body: { assetId, personId, x, y, width, height, ...size } }) => {
      const person = data.getPerson(personId);
      const box = { boundingBoxX1: x, boundingBoxY1: y, boundingBoxX2: x + width, boundingBoxY2: y + height };
      data.addFaces(assetId, factory.face({ ...size, ...box, person }));
      return { status: 201 };
    },
    getAllPeople: ({ params = {} }) => ({ json: data.peoplePage(params) }),
    mergePeople: ({ body }) => ({ json: data.mergePeople(body.ids) }),
    reassignFaces: ({ params }) => {
      const people = data.reassignFaces(params.id);
      return people ? { json: people } : notFound;
    },
    getUsersForPeople: ({ params = {} }) => ({ json: data.personUserList(params) }),
    upsertPeopleUsers: ({ body }) => {
      data.upsertPersonUsers(body);
      return { status: 204 };
    },
    removeUsersFromPeople: ({ body }) => {
      data.removePersonUsers(body);
      return { status: 204 };
    },
    getPersonThumbnail: ({ params }) => ({
      body: placeholderImage(undefined, params.id),
      contentType: 'image/svg+xml',
    }),

    getStack: ({ params }) => {
      const stack = data.getStack(params.id);
      return stack ? { json: stack } : notFound;
    },
    createStack: ({ body }) => ({ status: 201, json: data.createStack(body) }),
    updateStack: ({ params, body }) => {
      const stack = data.updateStack(params.id, body);
      return stack ? { json: stack } : notFound;
    },
    removeAssetFromStack: ({ params }) =>
      data.removeFromStack(params.id, params.assetId) ? { status: 204 } : notFound,
    deleteStacks: ({ body }) => {
      data.deleteStacks(body.ids);
      return { status: 204 };
    },

    getAllAlbums: ({ params = {} }) => ({ json: data.albumList(params.assetId) }),
    createAlbum: ({ body }) => ({ status: 201, json: data.createAlbum(body) }),
    deleteAlbum: ({ params }) => {
      data.deleteAlbum(params.id);
      return { status: 204 };
    },
    removeUserFromAlbum: ({ params }) =>
      data.removeUserFromAlbum(params.id, params.userId) ? { status: 204 } : notFound,
    updateAlbumUser: ({ params, body }) =>
      data.updateAlbumUser(params.id, params.userId, body.role) ? { status: 200 } : notFound,
    getAlbumMapMarkers: ({ params }) => ({ json: data.mapMarkers(params.id) }),
    getMapMarkers: () => ({ json: data.mapMarkers() }),
    reverseGeocode: () => ({ json: [] }),
    getAlbumInfo: ({ params }) => {
      const album = data.getAlbum(params.id);
      return album ? { json: album } : notFound;
    },
    updateAlbumInfo: ({ params, body }) => {
      const album = data.updateAlbum(params.id, body);
      return album ? { json: album } : notFound;
    },
    removeAssetFromAlbum: ({ params, body }) => ({ json: data.removeFromAlbum(params.id, body.ids) }),
    addAssetsToAlbum: ({ params, body }) => {
      data.addToAlbum(
        params.id,
        body.ids.map((id) => ({ id })),
      );
      return { json: body.ids.map((id) => ({ id, success: true })) };
    },

    searchMemories: ({ params = {} }) => ({ json: data.memoryList(params) }),
    memoriesStatistics: ({ params = {} }) => ({
      json: { total: data.memoryList({ ...params, page: 1, size: Infinity }).length },
    }),
    getMemory: ({ params }) => {
      const memory = data.getMemory(params.id);
      return memory ? { json: memory } : notFound;
    },
    updateMemory: ({ params, body }) => {
      const memory = data.updateMemory(params.id, body);
      return memory ? { json: memory } : notFound;
    },
    deleteMemory: ({ params }) => {
      data.deleteMemory(params.id);
      return { status: 204 };
    },
    removeMemoryAssets: ({ params, body }) => {
      const results = data.removeMemoryAssets(params.id, body.ids);
      return results ? { json: results } : notFound;
    },

    searchAssets: ({ body }) => ({ json: data.searchAssets(body) }),
    searchSmart: ({ body }) => ({ json: data.searchAssets(body) }),
    searchLargeAssets: () => ({ json: data.searchLargeAssets() }),
    getExploreData: () => ({ json: data.exploreData() }),
    getGeoSummary: ({ params }) => ({ json: data.geoSummary(params) }),
    getLandmarks: ({ params = {} }) => ({ json: data.landmarks(params) }),
    getUniqueOriginalPaths: () => ({ json: data.uniqueOriginalPaths() }),
    getAssetsByOriginalPath: ({ params }) => ({ json: data.assetsByOriginalPath(params.path) }),

    getAllSharedLinks: () => ({ json: data.sharedLinkList() }),
    removeSharedLink: ({ params }) => (data.removeSharedLink(params.id) ? { status: 204 } : notFound),
    getMySharedLink: ({ params = {} }) => {
      const link = data.getSharedLink(params);
      if (!link) {
        return notFound;
      }
      return link.password ? passwordRequired : { json: link };
    },
    sharedLinkLogin: ({ params = {}, body }) => {
      const link = data.getSharedLink(params);
      if (!link) {
        return notFound;
      }
      return link.password === body.password ? { json: link } : invalidPassword;
    },
    removeSharedLinkAssets: ({ params, body }) => {
      data.removeSharedLinkAssets(params.id, body.assetIds);
      return { json: body.assetIds.map((assetId) => ({ assetId, success: true })) };
    },
    getDownloadInfo: ({ body }) => ({ json: data.downloadInfo(body) }),
    downloadArchive: () => ({
      body: emptyZip,
      contentType: 'application/zip',
      headers: { 'Content-Disposition': 'attachment; filename="immich.zip"' },
    }),

    searchWorkflows: () => ({ json: data.workflowList() }),
    getWorkflowLogs: ({ params }) => ({ json: data.workflowLogPage(params) }),
    deleteWorkflow: ({ params }) => (data.deleteWorkflow(params.id) ? { status: 204 } : notFound),
    getWorkflowTriggers: () => ({
      json: Object.values(WorkflowTrigger).map((trigger) => ({ trigger, types: [WorkflowType.AssetV1] })),
    }),
    createWorkflow: ({ body }) => ({ status: 201, json: data.createWorkflow(body) }),
    updateWorkflow: ({ params, body }) => {
      const workflow = data.updateWorkflow(params.id, body);
      return workflow ? { json: workflow } : notFound;
    },
    searchPluginMethods: () => ({ json: data.pluginMethodList() }),
    searchPluginTemplates: () => ({ json: [] }),

    playAssetVideo: () => ({ body: minimalMp4, contentType: 'video/mp4' }),
    viewAsset: ({ params }) => media(params.id),
    downloadAsset: ({ params }) => media(params.id),
  };
};
