import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { setTimeout } from 'node:timers/promises';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { handlePromiseError } from 'src/utils/misc.js';

const LEASE_MS = 15_000;
const RELEASED = 'immich:lock:released';
const RENEW = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) end return 0`;
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('del', KEYS[1]) return redis.call('publish', '${RELEASED}', KEYS[1]) end return 0`;

@Injectable()
export class LockRepository implements OnApplicationShutdown {
  private readonly redis: Redis;
  private readonly subscriber: Redis;
  private readonly releases = new Map<string, PromiseWithResolvers<void>>();

  constructor(
    configRepository: ConfigRepository,
    private logger: LoggingRepository,
  ) {
    this.logger.setContext(LockRepository.name);
    this.redis = new Redis({ ...configRepository.getEnv().redis, lazyConnect: true });
    this.subscriber = this.redis.duplicate();
    this.subscriber.on('message', (_channel: string, key: string) => {
      this.releases.get(key)?.resolve();
      this.releases.delete(key);
    });
  }

  setup() {
    return this.subscriber.subscribe(RELEASED);
  }

  onApplicationShutdown() {
    this.redis.disconnect();
    this.subscriber.disconnect();
  }

  async lock(name: string): Promise<AsyncDisposable> {
    const key = `immich:lock:${name}`;
    const token = crypto.randomUUID();
    while (true) {
      const released = this.releases.getOrInsertComputed(key, () => Promise.withResolvers<void>());
      if ((await this.redis.set(key, token, 'PX', LEASE_MS, 'NX')) === 'OK') {
        break;
      }
      await Promise.race([released.promise, this.redis.pttl(key).then((lease) => setTimeout(Math.max(lease, 0)))]);
    }
    const renewal = setInterval(
      () => handlePromiseError(this.redis.eval(RENEW, 1, key, token, LEASE_MS), this.logger),
      LEASE_MS / 3,
    );
    return {
      [Symbol.asyncDispose]: async () => {
        clearInterval(renewal);
        await this.redis.eval(RELEASE, 1, key, token);
      },
    };
  }
}
