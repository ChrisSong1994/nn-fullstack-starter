/**
 * 缓存用的 Redis 客户端。
 *
 * 只做「读不到就回源」的简单缓存（当前用在权限快照上）；队列连接由 BullMQ
 * 自己管理，不复用这里的实例 —— BullMQ 要求 maxRetriesPerRequest: null，
 * 那个设置在普通命令上会让请求挂很久。
 */
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppEnvService } from '../../config/app-env.service.js';
import { REDIS_CLIENT } from './redis.constants.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly client: Redis,
    private readonly env: AppEnvService,
  ) {
    this.client.on('error', (error: Error) => {
      // Redis 挂了不应该让整个服务崩：缓存失效只是慢一点。
      this.logger.warn(`Redis 连接异常：${error.message}`);
    });
  }

  get raw(): Redis {
    return this.client;
  }

  /** 缓存不可用时返回 null，调用方自行回源。 */
  async getJson<T>(key: string): Promise<T | null> {
    try {
      const value = await this.client.get(this.prefixed(key));
      return value ? (JSON.parse(value) as T) : null;
    } catch (error) {
      this.logger.warn(`读取缓存 ${key} 失败：${(error as Error).message}`);
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds = 300): Promise<void> {
    try {
      await this.client.set(this.prefixed(key), JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      this.logger.warn(`写入缓存 ${key} 失败：${(error as Error).message}`);
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.client.del(this.prefixed(key));
    } catch (error) {
      this.logger.warn(`删除缓存 ${key} 失败：${(error as Error).message}`);
    }
  }

  /**
   * 按前缀清缓存用（例如角色一变，所有用户的权限快照都要失效）。
   * 用 SCAN 而不是 KEYS，避免在大 keyspace 上阻塞 Redis。
   */
  async delByPrefix(prefix: string): Promise<number> {
    const pattern = this.prefixed(`${prefix}*`);
    let cursor = '0';
    let removed = 0;
    try {
      do {
        const [next, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
        cursor = next;
        if (keys.length > 0) removed += await this.client.del(...keys);
      } while (cursor !== '0');
    } catch (error) {
      this.logger.warn(`按前缀清理缓存 ${prefix} 失败：${(error as Error).message}`);
    }
    return removed;
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit().catch(() => undefined);
  }

  private prefixed(key: string): string {
    return `nnfs:${this.env.get('NODE_ENV')}:${key}`;
  }
}
