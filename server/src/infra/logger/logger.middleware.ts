/**
 * HTTP 访问日志 + 请求 ID 注入。
 *
 * 两个职责合在一起是因为它们共享同一个时机：请求入口。
 *  - 给每个请求一个 `requestId`（带上入站的 `X-Request-Id`，没有就生成），写回响应头，
 *    并存进 ALS —— 业务日志因此自动带上它，排查时按 id 一 grep 就是一整条链路；
 *  - 响应结束时打一条访问日志（方法/路径/状态码/耗时/IP/用户/参数）。
 *
 * **为什么是「工厂 + 手工挂载」而不是 Nest 的 `configure()` 中间件**：
 * Nest 的模块中间件要等 `app.init()`（也就是 `listen()`）才注册，而 `bootstrap.ts` 里
 * better-auth 是手工挂在 express 上的 —— 那会排在 Nest 中间件**前面**，并且对匹配到的
 * 请求直接 `res.end()` 不往下走。结果是 `/api/auth/*` 既没有 requestId 也不进访问日志，
 * 而登录失败恰恰是最该被记下来的东西。所以在 bootstrap 里显式先挂本中间件，顺序完全可控。
 *
 * 参数的脱敏与截断见 `redact.ts`。
 */
import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { API_PREFIX } from '../../common/constants.js';
import { INBOUND_REQUEST_ID_PATTERN } from './logger.constants.js';
import { serializeParams } from './redact.js';
import { runWithRequestContext } from './request-context.js';

export interface HttpLoggerOptions {
  /** 关掉时只注入请求 ID，不记访问日志（业务日志不受影响）。 */
  enabled: boolean;
}

/** 不记访问日志的路径前缀（Swagger UI 一次打开就是几十个静态请求，纯噪音）。 */
const SKIPPED_PREFIXES = [`/${API_PREFIX}/docs`];

/** 取请求 ID：优先用入站头（跨服务串联时由上游给），否则生成一个。 */
export function resolveRequestId(request: Request): string {
  const inbound = request.headers['x-request-id'];
  const value = Array.isArray(inbound) ? inbound[0] : inbound;
  if (value && INBOUND_REQUEST_ID_PATTERN.test(value)) return value;
  return `req-${randomBytes(8).toString('hex')}`;
}

export function createHttpLogger({ enabled }: HttpLoggerOptions): RequestHandler {
  const logger = new Logger('HTTP');

  return (request: Request, response: Response, next: NextFunction): void => {
    const requestId = resolveRequestId(request);
    response.setHeader('X-Request-Id', requestId);

    // 把 next() 包进 ALS：后续的 body 解析、better-auth、守卫、控制器、服务里创建的
    // 异步资源都会继承这个上下文，于是它们打的日志自动带 requestId。
    runWithRequestContext({ requestId }, () => {
      if (enabled && !SKIPPED_PREFIXES.some((prefix) => request.path.startsWith(prefix))) {
        const start = process.hrtime.bigint();

        /**
         * 在 `finish` 时才读 body：本中间件挂在 `express.json()` **之前**（顺序见文件头），
         * 但 `finish` 回调跑在整条链路之后，那时 `req.body` 已经有值了。
         *
         * `/api/auth/*` 例外 —— better-auth 自己在 body parser 之前消费原始请求，
         * 所以那些请求没有 `req.body`，密码之类的东西也就永远不会进日志。
         */
        response.on('finish', () => {
          const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
          const parts: string[] = [];
          const query = serializeParams(request.query);
          const body = serializeParams((request as Request & { body?: unknown }).body);
          if (query) parts.push(`query=${query}`);
          if (body) parts.push(`body=${body}`);

          const user = (request as Request & { user?: { id: string } }).user;
          const line = [
            `${request.method} ${request.originalUrl} ${response.statusCode} ${durationMs.toFixed(1)}ms`,
            `- ${request.ip ?? '-'}`,
            `- ${user?.id ?? '-'}`,
            parts.length > 0 ? `params={${parts.join(', ')}}` : '',
          ]
            .filter(Boolean)
            .join(' ');

          // 显式恢复上下文：`finish` 是 EventEmitter 回调，别指望它一定继承到注册时的 ALS。
          runWithRequestContext({ requestId }, () => {
            // 5xx 用 error 级别打，好让它同时进 error-*.log，翻错误时不用在 application 里捞。
            if (response.statusCode >= 500) logger.error(line);
            else if (response.statusCode >= 400) logger.warn(line);
            else logger.log(line);
          });
        });
      }

      next();
    });
  };
}
