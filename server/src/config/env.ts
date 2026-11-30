/**
 * 环境变量的单一入口：用 zod 校验一次，之后全项目从 AppEnvService 取，
 * 不再直接摸 process.env（拼错的变量名会在启动时直接炸，而不是运行到一半才炸）。
 */
import { z } from 'zod';

import { resolveDatabaseUrl } from './database-url.js';

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off', '']);

/**
 * 严格解析布尔值。
 *
 * 两个坑都在这里踩过：
 *  - `z.coerce.boolean()` 会把字符串 'false' 当成 true；
 *  - 用 `z.unknown()` 打底时，**键缺失**（而不是值非法）会直接判失败，
 *    默认值根本没机会生效 —— 所以入参类型要显式包含 undefined。
 */
const booleanish = (defaultValue: boolean) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((value) => {
      if (value === undefined) return defaultValue;
      if (typeof value === 'boolean') return value;
      const normalized = value.trim().toLowerCase();
      if (TRUE_VALUES.has(normalized)) return true;
      if (FALSE_VALUES.has(normalized)) return false;
      // 认不出来就原样往下传，让 z.boolean() 报错，别猜。
      return value;
    })
    .pipe(z.boolean('只能是 true / false（或 1/0、yes/no、on/off）'));

/**
 * better-auth 的过期时间只吃**秒数**，.env 里写成 "15m"/"7d" 更好读，
 * 这里在解析阶段统一换算成秒，业务代码拿到的就是数字。
 */
const DURATION_UNITS: Record<string, number> = { s: 1, m: 60, h: 3_600, d: 86_400 };

export function parseDurationSeconds(value: string): number {
  const matched = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(value.trim());
  if (!matched) {
    throw new Error(`时长格式无法识别：${value}（形如 15m / 12h / 7d，或直接给秒数）`);
  }
  const amount = Number(matched[1]);
  return Math.round(amount * (DURATION_UNITS[matched[2] || 's'] ?? 1));
}

const duration = (defaultValue: string) =>
  z
    .string()
    .regex(/^\d+(\.\d+)?[smhd]?$/, '时长格式形如 15m / 12h / 7d，或直接给秒数')
    .default(defaultValue)
    .transform(parseDurationSeconds);

const port = (defaultValue: number) =>
  z.coerce.number().int().min(1).max(65535).default(defaultValue);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: port(5050),

    // better-auth
    BACKEND_URL: z.string().url().default('http://localhost:5050'),
    APP_WEB_URL: z.string().url().default('http://localhost:5055'),
    AUTH_TRUSTED_ORIGINS: z.string().default(''),
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, 'BETTER_AUTH_SECRET 至少 32 位，用 `openssl rand -base64 48` 生成'),
    AUTH_SESSION_EXPIRES_IN: duration('7d'),
    AUTH_SESSION_UPDATE_AGE: duration('1d'),
    AUTH_SESSION_FRESH_AGE: duration('1d'),
    AUTH_SESSION_REMEMBER_ME_EXPIRES_IN: duration('30d'),
    AUTH_COOKIE_SECURE: booleanish(false),
    AUTH_REQUIRE_EMAIL_VERIFICATION: booleanish(false),

    // seed 用的初始管理员
    ADMINISTRATOR_USER: z.string().min(1).default('admin'),
    ADMINISTRATOR_EMAIL: z.string().email().default('admin@example.com'),
    ADMINISTRATOR_PASSWORD: z.string().min(8).default('admin12345'),

    // Redis
    REDIS_HOST: z.string().min(1).default('127.0.0.1'),
    REDIS_PORT: port(6379),
    REDIS_PASSWORD: z.string().default(''),
    REDIS_DB: z.coerce.number().int().min(0).default(0),

    // PostgreSQL
    DATABASE_URL: z.string().default(''),
    DATABASE_HOST: z.string().default(''),
    DATABASE_PORT: port(5432),
    DATABASE_USER: z.string().default(''),
    DATABASE_PASSWORD: z.string().default(''),
    DATABASE_NAME: z.string().default(''),
    DATABASE_LOGGING: booleanish(false),

    // SMTP（留空 = 不发信，链路降级为打印日志）
    SMTP_HOST: z.string().default(''),
    SMTP_PORT: port(465),
    SMTP_SECURE: booleanish(true),
    SMTP_USER: z.string().default(''),
    SMTP_PASSWORD: z.string().default(''),
    MAIL_FROM: z.string().min(1).default('nnfs <no-reply@example.com>'),

    // oss（本步暂未使用）
    OSS_REGION: z.string().default(''),
    OSS_ENDPOINT: z.string().default(''),
    OSS_BUCKET_NAME: z.string().default(''),
    OSS_ACCELERATE_DOMAIN: z.string().default(''),
    OSS_ACCESS_KEY_ID: z.string().default(''),
    OSS_SECRET_ACCESS_KEY: z.string().default(''),

    // 日志落盘（见 src/infra/logger/）。全部有默认值，不配也能跑。
    /** 日志目录。相对路径按进程 cwd（`server/`）解析。 */
    LOG_DIR: z.string().min(1).default('logs'),
    /** 低于该级别的日志直接丢弃。 */
    LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'debug']).default('info'),
    /** 单个日志文件大小上限，超过就分片（winston-daily-rotate-file 的格式，如 50m / 1g）。 */
    LOG_MAX_SIZE: z
      .string()
      .regex(/^\d+(?:\.\d+)?[kmg]b?$/i, '形如 50m / 1g')
      .default('50m'),
    /** 日志保留时长或文件数（如 30d / 14）。 */
    LOG_MAX_FILES: z
      .string()
      .regex(/^\d+[dhms]?$/i, '形如 30d / 14')
      .default('30d'),
    /** 滚动后的归档是否 gzip 压缩。 */
    LOG_ZIP: booleanish(true),
    /** 是否记录 HTTP 访问日志。关掉只影响访问日志，业务日志照常。 */
    LOG_HTTP: booleanish(true),
  })
  .transform((env, ctx) => {
    const databaseUrl = resolveDatabaseUrl(env);
    if (!databaseUrl) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: '需要 DATABASE_URL，或同时提供 DATABASE_HOST / DATABASE_USER / DATABASE_NAME',
      });
      return z.NEVER;
    }
    const trustedOrigins = env.AUTH_TRUSTED_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    return {
      ...env,
      isProduction: env.NODE_ENV === 'production',
      /** 邮件里链接指向的前端地址，统一不带结尾斜杠。 */
      webUrl: env.APP_WEB_URL.replace(/\/+$/, ''),
      databaseUrl,
      /** better-auth 校验 Origin 的白名单，前端地址永远在内。 */
      trustedOrigins: [...new Set([env.APP_WEB_URL.replace(/\/+$/, ''), ...trustedOrigins])],
      /** SMTP_HOST 为空即「不发信，只打日志」。 */
      mailEnabled: env.SMTP_HOST.trim().length > 0,
    };
  });

export type AppEnv = z.infer<typeof envSchema>;

/**
 * @nestjs/config 的 validate 钩子：校验通过返回解析结果（会并入 ConfigService），
 * 失败则抛出带全部问题的错误，让进程在启动阶段就死掉。
 */
export function validateEnv(raw: Record<string, unknown>): AppEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`环境变量校验失败：\n${details}`);
  }
  return result.data;
}
