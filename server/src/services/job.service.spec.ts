import { AssetType, AssetVisibility, ImmichWorker, JobName, JobStatus, QueueName } from 'src/enum.js';
import { JobService } from 'src/services/job.service.js';
import type { JobItem } from 'src/types.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { newUuid } from 'test/small.factory.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

describe(JobService.name, () => {
  let sut: JobService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(JobService));

    mocks.config.getWorker.mockReturnValue(ImmichWorker.Microservices);
  });

  describe('onJobRun', () => {
    it('should process a successful job', async () => {
      mocks.job.run.mockResolvedValue(JobStatus.Success);

      const job: JobItem = { name: JobName.FileDelete, data: { files: ['path/to/file'] } };
      await sut.onJobRun(QueueName.BackgroundTask, job);

      expect(mocks.event.emit).toHaveBeenCalledWith('JobStart', QueueName.BackgroundTask, job);
      expect(mocks.event.emit).toHaveBeenCalledWith('JobSuccess', { job, response: JobStatus.Success });
      expect(mocks.event.emit).toHaveBeenCalledWith('JobComplete', QueueName.BackgroundTask, job);
      expect(mocks.logger.error).not.toHaveBeenCalled();
    });

    it('should emit JobError and rethrow when a job handler throws', async () => {
      const error = new Error('Job execution failed');
      mocks.job.run.mockRejectedValue(error);

      const job: JobItem = { name: JobName.FileDelete, data: { files: ['path/to/file'] } };
      await expect(sut.onJobRun(QueueName.BackgroundTask, job)).rejects.toThrow(error);

      expect(mocks.event.emit).toHaveBeenCalledWith('JobStart', QueueName.BackgroundTask, job);
      expect(mocks.event.emit).toHaveBeenCalledWith('JobError', { job, error });
      expect(mocks.event.emit).toHaveBeenCalledWith('JobComplete', QueueName.BackgroundTask, job);
      expect(mocks.event.emit).not.toHaveBeenCalledWith('JobSuccess', expect.anything());
    });

    it.each([JobStatus.Success, JobStatus.Skipped])(
      'should queue metadata extraction after a %s sidecar check and preserve its source',
      async (status) => {
        mocks.job.run.mockResolvedValue(status);
        const job: JobItem = { name: JobName.SidecarCheck, data: { id: 'asset-1', source: 'upload' } };

        await sut.onJobRun(QueueName.Sidecar, job);

        expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({
          name: JobName.AssetExtractMetadata,
          data: { id: 'asset-1', source: 'upload' },
        });
        expect(mocks.job.queueAll).not.toHaveBeenCalled();
      },
    );

    it('should not queue metadata extraction after a failed sidecar check', async () => {
      mocks.job.run.mockResolvedValue(JobStatus.Failed);

      await sut.onJobRun(QueueName.Sidecar, { name: JobName.SidecarCheck, data: { id: 'asset-1', source: 'upload' } });

      expect(mocks.job.queue).not.toHaveBeenCalled();
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    const tests: Array<{
      description: string;
      item: JobItem;
      asset?: ReturnType<typeof AssetFactory.create>;
      queue?: JobItem;
      queueAll?: JobItem[];
      events?: string[];
    }> = [
      {
        description: 'storage template migration of an upload',
        item: { name: JobName.StorageTemplateMigrationSingle, data: { id: 'asset-1', source: 'upload' } },
        queue: { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1', source: 'upload' } },
      },
      {
        description: 'storage template migration without a source',
        item: { name: JobName.StorageTemplateMigrationSingle, data: { id: 'asset-1' } },
      },
      {
        description: 'person thumbnail generation',
        item: { name: JobName.PersonGenerateThumbnail, data: { ownerId: 'owner-1', personGroupId: 'person-group-1' } },
        events: ['on_person_thumbnail'],
      },
      {
        description: 'image thumbnail generation without a source',
        item: { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1' } },
        asset: AssetFactory.create({ id: 'asset-1', visibility: AssetVisibility.Timeline }),
      },
      {
        description: 'video thumbnail generation without a source',
        item: { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1' } },
        asset: AssetFactory.create({ id: 'asset-1', type: AssetType.Video, visibility: AssetVisibility.Timeline }),
      },
      {
        description: 'image thumbnail generation of an upload',
        item: { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1', source: 'upload' } },
        asset: AssetFactory.create({
          id: 'asset-1',
          livePhotoVideoId: newUuid(),
          visibility: AssetVisibility.Timeline,
        }),
        queueAll: [
          { name: JobName.SmartSearch, data: { id: 'asset-1', source: 'upload' } },
          { name: JobName.AssetDetectFaces, data: { id: 'asset-1', source: 'upload' } },
          { name: JobName.Ocr, data: { id: 'asset-1', source: 'upload' } },
        ],
        events: ['on_upload_success'],
      },
      {
        description: 'video thumbnail generation of an upload',
        item: { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1', source: 'upload' } },
        asset: AssetFactory.create({ id: 'asset-1', type: AssetType.Video, visibility: AssetVisibility.Timeline }),
        queueAll: [
          { name: JobName.SmartSearch, data: { id: 'asset-1', source: 'upload' } },
          { name: JobName.AssetDetectFaces, data: { id: 'asset-1', source: 'upload' } },
          { name: JobName.Ocr, data: { id: 'asset-1', source: 'upload' } },
          { name: JobName.AssetEncodeVideo, data: { id: 'asset-1', source: 'upload' } },
        ],
        events: ['on_upload_success'],
      },
      {
        description: 'smart search without a source',
        item: { name: JobName.SmartSearch, data: { id: 'asset-1' } },
      },
    ];

    it.each(tests)('should handle a successful $description', async ({ item, asset, queue, queueAll, events }) => {
      if (asset) {
        mocks.asset.getByIdsWithAllRelationsButStacks.mockResolvedValue([asset as never]);
      }
      mocks.job.run.mockResolvedValue(JobStatus.Success);

      await sut.onJobRun(QueueName.BackgroundTask, item);

      if (queue) {
        expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith(queue);
      } else {
        expect(mocks.job.queue).not.toHaveBeenCalled();
      }
      if (queueAll) {
        expect(mocks.job.queueAll).toHaveBeenCalledExactlyOnceWith(queueAll);
      } else {
        expect(mocks.job.queueAll).not.toHaveBeenCalled();
      }
      expect(mocks.websocket.clientSend.mock.calls.map(([event]) => event)).toEqual(events ?? []);
    });

    it('should notify the owner when a person thumbnail is generated', async () => {
      mocks.job.run.mockResolvedValue(JobStatus.Success);

      await sut.onJobRun(QueueName.BackgroundTask, {
        name: JobName.PersonGenerateThumbnail,
        data: { ownerId: 'owner-1', personGroupId: 'person-group-1' },
      });

      expect(mocks.websocket.clientSend).toHaveBeenCalledExactlyOnceWith(
        'on_person_thumbnail',
        'owner-1',
        'person-group-1',
      );
    });

    it.each(tests.filter(({ queue, queueAll, events }) => queue || queueAll || events))(
      'should not follow up a failed $description',
      async ({ item, asset }) => {
        if (asset) {
          mocks.asset.getByIdsWithAllRelationsButStacks.mockResolvedValue([asset as never]);
        }
        mocks.job.run.mockResolvedValue(JobStatus.Failed);

        await sut.onJobRun(QueueName.BackgroundTask, item);

        expect(mocks.job.queue).not.toHaveBeenCalled();
        expect(mocks.job.queueAll).not.toHaveBeenCalled();
        expect(mocks.websocket.clientSend).not.toHaveBeenCalled();
      },
    );
  });
});
