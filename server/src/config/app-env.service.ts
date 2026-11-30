/**
 * 带类型的 env 读取入口。业务代码注入它，别直接注入 ConfigService，
 * 这样 key 拼错、类型写错都会在编译期发现。
 */
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AppEnv } from './env.js';

@Injectable()
export class AppEnvService {
  constructor(private readonly config: ConfigService) {}

  get<K extends keyof AppEnv>(key: K): AppEnv[K] {
    const value = this.config.get(key, { infer: true });
    if (value === undefined) {
      // 走到这里说明 AppEnv 里有这个 key 但 .env 和默认值都没给出来，
      // 属于 schema 写漏了，直接炸比带着 undefined 跑下去好。
      throw new Error(`环境变量 ${String(key)} 未配置`);
    }
    return value as AppEnv[K];
  }

  get isProduction(): boolean {
    return this.get('isProduction');
  }

  get webUrl(): string {
    return this.get('webUrl');
  }

  get databaseUrl(): string {
    return this.get('databaseUrl');
  }

  get trustedOrigins(): string[] {
    return this.get('trustedOrigins');
  }

  get mailEnabled(): boolean {
    return this.get('mailEnabled');
  }
}
