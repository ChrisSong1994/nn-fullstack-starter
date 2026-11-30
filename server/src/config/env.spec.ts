/**
 * 环境变量解析的单元测试。
 *
 * 重点覆盖两处容易被改坏的细节：
 *  - 布尔值解析必须严格（历史上 `z.coerce.boolean()` 会把 "false" 当 true）；
 *  - 时长统一换算成秒（better-auth 只吃秒数，写错单位会静默缩短会话）。
 */
import { describe, expect, it } from 'vitest';

import { buildDatabaseUrl, resolveDatabaseUrl } from './database-url.js';
import { parseDurationSeconds, validateEnv } from './env.js';

/** 一份最小的可用配置：除被测字段外都补齐。 */
const baseEnv: Record<string, unknown> = {
  NODE_ENV: 'test',
  BETTER_AUTH_SECRET: 'x'.repeat(48),
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/nnfs_dev',
};

describe('parseDurationSeconds', () => {
  it('支持 s / m / h / d 与纯秒数', () => {
    expect(parseDurationSeconds('30s')).toBe(30);
    expect(parseDurationSeconds('15m')).toBe(900);
    expect(parseDurationSeconds('12h')).toBe(43_200);
    expect(parseDurationSeconds('7d')).toBe(604_800);
    expect(parseDurationSeconds('90')).toBe(90);
  });

  it('格式不认识时报错而不是静默当成 0', () => {
    expect(() => parseDurationSeconds('7 days')).toThrow(/时长格式无法识别/);
    expect(() => parseDurationSeconds('')).toThrow(/时长格式无法识别/);
  });
});

describe('数据库连接串', () => {
  it('用户名 / 密码里的特殊字符会被转义', () => {
    const url = buildDatabaseUrl({
      host: 'db.example.com',
      port: 5433,
      user: 'user@corp',
      password: 'p@ss:w/ord',
      name: 'nnfs_dev',
    });
    expect(url).toBe(
      'postgresql://user%40corp:p%40ss%3Aw%2Ford@db.example.com:5433/nnfs_dev?schema=public',
    );
  });

  it('优先用 DATABASE_URL，没有才用分项拼装', () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: 'postgresql://a:b@c:5432/d' })).toBe(
      'postgresql://a:b@c:5432/d',
    );
    expect(
      resolveDatabaseUrl({
        DATABASE_URL: '',
        DATABASE_HOST: 'h',
        DATABASE_PORT: '5432',
        DATABASE_USER: 'u',
        DATABASE_PASSWORD: 'p',
        DATABASE_NAME: 'd',
      }),
    ).toBe('postgresql://u:p@h:5432/d?schema=public');
  });

  it('信息不全时返回 null（交给 zod 报「缺少 DATABASE_URL」）', () => {
    expect(resolveDatabaseUrl({ DATABASE_HOST: 'h' })).toBeNull();
  });
});

describe('validateEnv', () => {
  it('默认值：会话 7 天、前端地址去掉结尾斜杠、trustedOrigins 去重且含前端地址', () => {
    const env = validateEnv({
      ...baseEnv,
      APP_WEB_URL: 'http://localhost:5055/',
      AUTH_TRUSTED_ORIGINS: 'http://localhost:5055, http://localhost:3000',
    });

    expect(env.AUTH_SESSION_EXPIRES_IN).toBe(604_800);
    expect(env.webUrl).toBe('http://localhost:5055');
    expect(env.trustedOrigins).toEqual(['http://localhost:5055', 'http://localhost:3000']);
    expect(env.isProduction).toBe(false);
  });

  it('"false" 就是 false（不能被字符串悄悄变成 true）', () => {
    const env = validateEnv({
      ...baseEnv,
      AUTH_COOKIE_SECURE: 'false',
      AUTH_REQUIRE_EMAIL_VERIFICATION: 'true',
    });

    expect(env.AUTH_COOKIE_SECURE).toBe(false);
    expect(env.AUTH_REQUIRE_EMAIL_VERIFICATION).toBe(true);
  });

  it('无法识别的布尔值直接报错', () => {
    expect(() => validateEnv({ ...baseEnv, AUTH_COOKIE_SECURE: 'maybe' })).toThrow(
      /环境变量校验失败/,
    );
  });
  it('SMTP_HOST 为空时 mailEnabled=false（邮件降级为打日志）', () => {
    expect(validateEnv(baseEnv).mailEnabled).toBe(false);
    expect(validateEnv({ ...baseEnv, SMTP_HOST: 'smtp.example.com' }).mailEnabled).toBe(true);
  });

  it('数据库信息缺失时抛出可读的错误', () => {
    expect(() => validateEnv({ BETTER_AUTH_SECRET: 'x'.repeat(48) })).toThrow(
      /需要 DATABASE_URL/,
    );
  });

  it('BETTER_AUTH_SECRET 太短时拒绝启动', () => {
    expect(() => validateEnv({ ...baseEnv, BETTER_AUTH_SECRET: 'short' })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });
});
