import { ModuleRef } from '@nestjs/core';
import { Queue } from 'bullmq';
import { GEOCODER_CLEANUP_DELAY, GEOCODING_REQUEST_HISTORY_SIZE } from 'src/constants.js';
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

const newJobRepository = (queue: Pick<Queue, 'clean'> | Pick<Queue, 'getJobState' | 'getDeduplicationJobId'>) => {
  const moduleRef = { get: () => queue } as unknown as ModuleRef;
  const { config, event, logger } = getMocks();
  return new JobRepository(
    moduleRef,
    config as unknown as ConfigRepository,
    event as unknown as EventRepository,
    logger as unknown as LoggingRepository,
  );
};

describe(JobRepository.name, () => {
  it('deduplicates a geocoding request and its pending batches independently and frees a failed request', () => {
    const sut = newJobRepository(newFailedQueue(0));
    const data = { requestId: 'abc', target: { preset: 'cities', selection: 'test' } };
    const retry = { attempts: 6, backoff: { type: 'exponential', delay: 10_000 } };
    expect(sut['getJobOptions']({ name: JobName.AssetGeocodeQueueAll, data })).toEqual({
      jobId: 'geocode-abc',
      removeOnComplete: { count: GEOCODING_REQUEST_HISTORY_SIZE },
      removeOnFail: true,
      ...retry,
    });
    expect(sut['getJobOptions']({ name: JobName.AssetGeocode, data: { ...data, ids: ['asset'] } })).toEqual({
      deduplication: { id: 'geocode-abc-asset' },
      ...retry,
    });
  });

  it.each([
    [{ selectionKey: 'desired' }, 'geocoder-install-desired'],
    [{ repair: 'damaged' }, 'geocoder-install-damaged'],
    [undefined, 'geocoder-install-configured'],
  ] as const)('keeps one more dataset install queued while the same install is running', (data, id) => {
    const sut = newJobRepository(newFailedQueue(0));
    expect(sut['getJobOptions']({ name: JobName.GeocoderInstall, data })).toEqual({
      deduplication: { id, keepLastIfActive: true },
      removeOnComplete: true,
      removeOnFail: true,
    });
  });

  it.each([
    ['waiting', true],
    ['active', true],
    ['unknown', false],
    ['failed', false],
  ] as const)('reports a configured dataset install in state %s', async (state, pending) => {
    const getDeduplicationJobId = vi.fn().mockResolvedValue('7');
    const getJobState = vi.fn().mockResolvedValue(state);
    const sut = newJobRepository({ getDeduplicationJobId, getJobState });
    expect(await sut.isGeocoderInstallPending('desired')).toBe(pending);
    expect(getDeduplicationJobId).toHaveBeenCalledExactlyOnceWith('geocoder-install-desired');
    expect(getJobState).toHaveBeenCalledExactlyOnceWith('7');
  });

  it('reports no dataset install when none is queued for the selection', async () => {
    const getDeduplicationJobId = vi.fn().mockResolvedValue(null);
    const getJobState = vi.fn();
    const sut = newJobRepository({ getDeduplicationJobId, getJobState });
    expect(await sut.isGeocoderInstallPending('desired')).toBe(false);
    expect(getJobState).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps one more dataset check queued while a check is running for nightly=%s', (nightly) => {
    const sut = newJobRepository(newFailedQueue(0));
    expect(sut['getJobOptions']({ name: JobName.GeocoderUpdate, data: { nightly } })).toEqual({
      deduplication: { id: 'geocoder-update', keepLastIfActive: true },
      removeOnComplete: true,
      removeOnFail: true,
    });
  });

  it('keeps one pending seed place search build and permits a retry after it settles', () => {
    const sut = newJobRepository(newFailedQueue(0));
    expect(sut['getJobOptions']({ name: JobName.GeocoderSeedSearch })).toEqual({
      jobId: 'geocoder-seed-search',
      removeOnComplete: true,
      removeOnFail: true,
    });
  });

  it('delays and deduplicates cleanup until after the retirement grace period', () => {
    const sut = newJobRepository(newFailedQueue(0));
    expect(sut['getJobOptions']({ name: JobName.GeocoderCleanup })).toEqual({
      delay: GEOCODER_CLEANUP_DELAY,
      deduplication: { id: JobName.GeocoderCleanup, ttl: GEOCODER_CLEANUP_DELAY },
    });
  });

  describe('clear', () => {
    it('should remove every failed job when there are more than a thousand', async () => {
      const queue = newFailedQueue(2500);
      const sut = newJobRepository(queue);

      await expect(sut.clear(QueueName.ThumbnailGeneration, QueueCleanType.Failed)).resolves.toBe(2500);

      expect(queue.failed).toHaveLength(0);
    });
  });
});
