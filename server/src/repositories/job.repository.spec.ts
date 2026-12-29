import { ModuleRef } from '@nestjs/core';
import { Queue } from 'bullmq';
import { JobName, QueueCleanType, QueueName } from 'src/enum.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { getMocks } from 'test/utils.js';

const newFailedQueue = (count: number) => {
  const failed = Array.from({ length: count }, (_, index) => `job-${index}`);
  const clean = vitest.fn<Queue['clean']>((grace, limit, type) => {
    expect(grace).toBe(0);
    expect(type).toBe('failed');
    return Promise.resolve(failed.splice(0, limit > 0 ? limit : failed.length));
  });
  return { failed, clean };
};

const newQueue = () => ({
  add: vitest.fn<Queue['add']>().mockResolvedValue({} as never),
  addBulk: vitest.fn<Queue['addBulk']>().mockResolvedValue([]),
  clean: vitest.fn<Queue['clean']>().mockResolvedValue([]),
});

const newJobRepository = (queue: Partial<Queue>) => {
  const moduleRef = { get: () => queue } as unknown as ModuleRef;
  const { config, event, logger } = getMocks();
  const sut = new JobRepository(
    moduleRef,
    config as unknown as ConfigRepository,
    event as unknown as EventRepository,
    logger as unknown as LoggingRepository,
  );
  (sut as unknown as { handlers: Record<string, { queueName: QueueName }> }).handlers = {
    [JobName.AssetGenerateThumbnails]: { queueName: QueueName.ThumbnailGeneration },
    [JobName.AssetEncodeVideo]: { queueName: QueueName.VideoConversion },
  };
  return sut;
};

describe(JobRepository.name, () => {
  describe('clear', () => {
    it('should remove every failed job when there are more than a thousand', async () => {
      const queue = newFailedQueue(2500);
      const sut = newJobRepository(queue);

      await sut.clear(QueueName.BackgroundTask, QueueCleanType.Failed);

      expect(queue.failed).toHaveLength(0);
      expect(queue.clean).toHaveBeenCalledTimes(3);
      expect(queue.clean).toHaveBeenNthCalledWith(1, 0, 1000, 'failed');
      expect(queue.clean).toHaveBeenNthCalledWith(2, 0, 1000, 'failed');
      expect(queue.clean).toHaveBeenNthCalledWith(3, 0, 1000, 'failed');
    });

    it('should stop when fewer than a thousand jobs are removed', async () => {
      const queue = newFailedQueue(1500);
      const sut = newJobRepository(queue);

      await sut.clear(QueueName.BackgroundTask, QueueCleanType.Failed);

      expect(queue.failed).toHaveLength(0);
      expect(queue.clean).toHaveBeenCalledTimes(2);
      expect(queue.clean).toHaveBeenNthCalledWith(1, 0, 1000, 'failed');
      expect(queue.clean).toHaveBeenNthCalledWith(2, 0, 1000, 'failed');
    });
  });

  describe('queueAll', () => {
    it('should deduplicate thumbnail generation jobs per asset', async () => {
      const queue = newQueue();
      const sut = newJobRepository(queue);

      await sut.queueAll([
        { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1' } },
        { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-2' } },
      ]);

      expect(queue.add).toHaveBeenCalledTimes(2);
      expect(queue.add).toHaveBeenNthCalledWith(1, JobName.AssetGenerateThumbnails, { id: 'asset-1' }, {
        deduplication: { id: 'AssetGenerateThumbnails/asset-1//' },
      });
      expect(queue.add).toHaveBeenNthCalledWith(2, JobName.AssetGenerateThumbnails, { id: 'asset-2' }, {
        deduplication: { id: 'AssetGenerateThumbnails/asset-2//' },
      });
      expect(queue.addBulk).not.toHaveBeenCalled();
    });

    it('should include source and notify in the deduplication id', async () => {
      const queue = newQueue();
      const sut = newJobRepository(queue);

      await sut.queueAll([
        { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1', source: 'upload' } },
        { name: JobName.AssetGenerateThumbnails, data: { id: 'asset-1', notify: true } },
      ]);

      expect(queue.add).toHaveBeenCalledTimes(2);
      expect(queue.add).toHaveBeenNthCalledWith(
        1,
        JobName.AssetGenerateThumbnails,
        { id: 'asset-1', source: 'upload' },
        { deduplication: { id: 'AssetGenerateThumbnails/asset-1/upload/' } },
      );
      expect(queue.add).toHaveBeenNthCalledWith(
        2,
        JobName.AssetGenerateThumbnails,
        { id: 'asset-1', notify: true },
        { deduplication: { id: 'AssetGenerateThumbnails/asset-1//true' } },
      );
      expect(queue.addBulk).not.toHaveBeenCalled();
    });

    it('should add other jobs in bulk without deduplication', async () => {
      const queue = newQueue();
      const sut = newJobRepository(queue);

      await sut.queueAll([{ name: JobName.AssetEncodeVideo, data: { id: 'asset-1' } }]);

      expect(queue.add).not.toHaveBeenCalled();
      expect(queue.addBulk).toHaveBeenCalledTimes(1);
      expect(queue.addBulk).toHaveBeenCalledWith([
        { name: JobName.AssetEncodeVideo, data: { id: 'asset-1' }, options: undefined },
      ]);
      expect(queue.clean).not.toHaveBeenCalled();
    });
  });
});
