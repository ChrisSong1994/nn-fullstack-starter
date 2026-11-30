/**
 * 应用日志器：把 Nest 的 `Logger` 接到 winston 上。
 *
 * 接法（见 `bootstrap.ts`）：`NestFactory.create(AppModule, { bufferLogs: true })`
 * → `app.useLogger(createAppLogger(env))` → `app.flushLogs()`。
 * 这样有两个好处：
 *  - 日志配置仍然只从 `config/env.ts` 一处来，不需要 logger 自己去 dotenv；
 *  - `bufferLogs` 把容器初始化阶段的日志先攒着，换了 logger 再补写，早期日志不丢。
 *
 * 之后所有 `new Logger('X').log(...)` / `logger.error(...)` 都会落进 `logs/`，
 * 其中 error 级别额外进 `error-*.log`（`AllExceptionsFilter` 的 5xx 就是这么进来的）。
 */
import type { LoggerService } from '@nestjs/common';
import { WinstonModule } from 'nest-winston';
import winston from 'winston';

import type { AppEnvService } from '../../config/app-env.service.js';
import { initLogStore, logStoreOptions } from './log-store.js';

export function createAppLogger(env: AppEnvService): LoggerService {
  const options = logStoreOptions(env);
  const { transports } = initLogStore(options);

  const all: winston.transport[] = [transports.application, transports.error];
  // 生产只写文件（容器里 stdout 由平台收，重复打没意义）；本地多一路带颜色的控制台。
  if (!env.isProduction) all.push(createConsoleTransport());

  return WinstonModule.createLogger({ level: options.level, transports: all });
}

/**
 * `info` 的字段是宽松类型（logform 的索引签名给的是 `any`），拼字符串前收窄一次 ——
 * 免得哪天塞进来一个对象，日志里出现 `[object Object]`。
 */
function asText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** 本地控制台输出：人能读的一行，不是 JSON —— 文件里那份才是给机器解析的。 */
function createConsoleTransport(): winston.transport {
  return new winston.transports.Console({
    format: winston.format.combine(
      winston.format.timestamp({ format: 'HH:mm:ss' }),
      winston.format.colorize({ all: false }),
      winston.format.printf((info) => {
        const scope = asText(info.context);
        const trace = asText(info.requestId);
        const stack = asText(info.stack);
        // stack 单独一行，多行堆栈才不会被压成一行。
        return [
          info.timestamp,
          info.level,
          scope ? ` [${scope}]` : '',
          trace ? ` (${trace})` : '',
          ' ',
          asText(info.message) ?? '',
          stack ? `\n${stack}` : '',
        ].join('');
      }),
    ),
  });
}
