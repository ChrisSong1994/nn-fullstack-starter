/**
 * Redis 相关常量与连接配置。
 */
import type { AppEnvService } from '../../config/app-env.service.js';

/** 共享 ioredis 实例（缓存用）。 */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

/** BullMQ 队列名。 */
export const MAIL_QUEUE = 'mail';

export interface RedisConnectionConfig {
  host: string;
  port: number;
  db: number;
  password?: string;
  /**
   * BullMQ 要求 null（它的阻塞命令不该被 ioredis 的重试上限打断）；
   * 普通缓存客户端相反 —— 要给个上限，否则 Redis 挂掉时请求会一直挂着。
   */
  maxRetriesPerRequest: number | null;
}

function base(env: AppEnvService) {
  const password = env.get('REDIS_PASSWORD');
  return {
    host: env.get('REDIS_HOST'),
    port: env.get('REDIS_PORT'),
    db: env.get('REDIS_DB'),
    ...(password ? { password } : {}),
  };
}

/** 缓存客户端用：失败要尽快报错。 */
export function buildRedisConnection(env: AppEnvService): RedisConnectionConfig {
  return { ...base(env), maxRetriesPerRequest: 3 };
}

/** BullMQ 用。 */
export function buildQueueConnection(env: AppEnvService): RedisConnectionConfig {
  return { ...base(env), maxRetriesPerRequest: null };
}
