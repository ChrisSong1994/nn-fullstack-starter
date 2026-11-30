/**
 * 日志**写入端**的单例。
 *
 * 为什么不用 Nest 的 DI：`NestFactory.create(AppModule, { ... })` 要等容器起来才拿得到
 * provider，而日志在最早期（bootstrap、模块初始化、启动失败）就得能写。所以这里用
 * 一个模块级记忆化单例：`createAppLogger()` 和查询用的 `LogsService` 都走
 * `initLogStore()`，拿到的是**同一组 transport 和同一个目录** —— 否则「写」和「读/清空」
 * 会各按各的理解去动文件，那是排查线上问题时最不想遇到的坑。
 */
import { mkdirSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { LOG_FILE_TYPES, type LogFileType } from '@nnfs/shared';
import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';

import type { AppEnvService } from '../../config/app-env.service.js';
import { currentRequestContext } from './request-context.js';

export interface LogStoreOptions {
  /** 日志目录；相对路径按进程 cwd（也就是 `server/`）解析。 */
  dir: string;
  /** 低于该级别的日志直接丢弃。 */
  level: string;
  /** 单文件大小上限，超过就分片，如 `50m`。 */
  maxSize: string;
  /** 保留多久，如 `30d`。 */
  maxFiles: string;
  /** 滚动后的文件是否 gzip 归档。 */
  zip: boolean;
}

export interface LogStore {
  /** 已解析成绝对路径的日志目录。 */
  dir: string;
  /** 两条日志流各一个写入端，按 `LogFileType` 索引。 */
  transports: Record<LogFileType, DailyRotateFile>;
}

/** 从环境变量算出写入端配置（`createAppLogger` 与 `LogsService` 共用，保证口径一致）。 */
export function logStoreOptions(env: AppEnvService): LogStoreOptions {
  const configured = env.get('LOG_DIR');
  return {
    dir: isAbsolute(configured) ? configured : resolve(process.cwd(), configured),
    level: env.get('LOG_LEVEL'),
    maxSize: env.get('LOG_MAX_SIZE'),
    maxFiles: env.get('LOG_MAX_FILES'),
    zip: env.get('LOG_ZIP'),
  };
}

/**
 * 每条日志落盘时补上当前请求的 `requestId`。
 *
 * `info` 的类型来自 logform，没有 `requestId` 字段，所以这里断言一下再写 ——
 * 比给 logform 做一次全局 module augmentation 要轻。
 */
const withRequestId = winston.format((info) => {
  const context = currentRequestContext();
  if (context) (info as { requestId?: string }).requestId = context.requestId;
  return info;
});

/**
 * 收拾 nest-winston 留下的两个噪音字段。
 *
 * `WinstonLogger.error(message, trace, context)` 会把堆栈塞成 `stack: [trace]`（**数组**），
 * 而 Nest 大多数时候不传 trace —— 落盘就成了 `"stack":[null]`。传 `Error` 对象时它还会额外
 * 塞一个 `error` 字段，JSON 化之后是空对象 `{}`。两种情况都只是占地方，这里统一抹平：
 *  - `stack`：数组/字符串统一成一个字符串，空的就删掉字段；
 *  - `error`：堆栈和 message 都已经有了，删掉。
 */
const cleanErrorFields = winston.format((info) => {
  const record = info as { stack?: unknown; error?: unknown };

  const raw = record.stack;
  const stack = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string' && item.length > 0).join('\n')
    : typeof raw === 'string'
      ? raw
      : '';
  if (stack.length > 0) record.stack = stack;
  else delete record.stack;

  delete record.error;
  return info;
});

let store: LogStore | undefined;

/**
 * 建（或复用）写入端。多个调用点会重复调用，所以必须是幂等的。
 */
export function initLogStore(options: LogStoreOptions): LogStore {
  if (store) return store;

  // 目录可能不存在（首次启动 / 换了 LOG_DIR），先建出来，否则 transport 会静默丢日志。
  mkdirSync(options.dir, { recursive: true });

  // 所有流共用同一套格式：一行一条 JSON，方便查看器逐行解析，也方便 grep。
  const lineFormat = winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    withRequestId(),
    cleanErrorFields(),
    winston.format.json(),
  );

  const transports = Object.fromEntries(
    LOG_FILE_TYPES.map((type) => [
      type,
      new DailyRotateFile({
        dirname: options.dir,
        filename: `${type}-%DATE%.log`,
        datePattern: 'YYYY-MM-DD',
        // 只有 error 流限级别；application 流接收所有级别（由 logger 的 level 兜底）。
        level: type === 'error' ? 'error' : undefined,
        zippedArchive: options.zip,
        maxSize: options.maxSize,
        maxFiles: options.maxFiles,
        format: lineFormat,
      }),
    ]),
  ) as Record<LogFileType, DailyRotateFile>;

  store = { dir: options.dir, transports };
  return store;
}

/** 取已经初始化好的写入端。 */
export function getLogStore(): LogStore {
  if (!store) {
    // 只可能是调用顺序写错了（没先 initLogStore）—— 直接炸，别让日志悄悄写丢。
    throw new Error('日志写入端尚未初始化，请先调用 initLogStore()');
  }
  return store;
}
