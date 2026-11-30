/**
 * 应用装配。抽成函数是为了让 e2e 测试能拿到和线上**完全一样**的实例
 * （含 better-auth 的原生挂载与全局前缀），而不是各自再拼一遍。
 */
import { type INestApplication, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import express, { type Express } from 'express';

import { AppModule } from './app.module.js';
import { AuthService } from './auth/auth.service.js';
import { API_PREFIX, AUTH_PATH_PATTERN } from './common/constants.js';
import { AppEnvService } from './config/app-env.service.js';
import { createAppLogger } from './infra/logger/logger.js';
import { createHttpLogger } from './infra/logger/logger.middleware.js';

export interface CreatedApp {
  app: NestExpressApplication;
  env: AppEnvService;
}

export async function createApp(): Promise<CreatedApp> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // ★ 必须关掉内置的 body parser：better-auth 需要拿到未被消费的原始请求，
    //   而且它自己挂在 express.json() **之前**。
    bodyParser: false,
    // 容器初始化阶段的日志先攒着：真正的 logger 要等 env 校验完才建得出来（见下），
    // 攒住再 flush，启动期的日志才不会丢。
    bufferLogs: true,
  });

  const env = app.get(AppEnvService);

  // 换成落盘的 logger：之后所有 `new Logger(...)` 都写进 logs/（含 error-*.log）。
  app.useLogger(createAppLogger(env));
  app.flushLogs();

  const instance = app.getHttpAdapter().getInstance() as Express;
  const authService = app.get(AuthService);

  // ── 0) 最先装访问日志 + 请求 ID ──────────────────────────────────────────
  // 必须早于 better-auth：它对 /api/auth/* 直接结束响应、不往下走，挂晚了这些请求
  // 就没有 requestId 也不进访问日志 —— 而登录失败正是最该留下的记录。
  // 顺序的完整说明见 infra/logger/logger.middleware.ts 的文件头。
  instance.use(createHttpLogger({ enabled: env.get('LOG_HTTP') }));

  // ── 1) better-auth 先挂：只截 /api/auth 开头的请求，其余原样透传 ──────────
  // 直接挂到根上（而不是 app.use('/api/auth', ...)），是为了不让 express 改写
  // req.url —— better-auth 是按完整路径匹配的。
  instance.use((req, res, next) => {
    if (!AUTH_PATH_PATTERN.test(req.url)) {
      next();
      return;
    }
    authService.handler(req, res);
  });

  // ── 2) 之后再装 JSON / 表单解析，供 Nest 的控制器使用 ────────────────────
  instance.use(express.json({ limit: '2mb' }));
  instance.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();

  // 浏览器直连后端（不经 next 的 rewrite 代理）时需要 CORS；
  // 必须给具体来源 + credentials，不能用 '*'。
  app.enableCors({
    origin: env.trustedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  if (!env.isProduction) {
    setupSwagger(app);
  }

  return { app, env };
}

/** OpenAPI 文档：非生产环境挂在 /api/docs。 */
function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('nnfs API')
    .setDescription(
      [
        '业务接口（`/api/*`）**成功时直接返回数据**（例如 `/api/me` 返回 `{ user, roles, permissions }`），',
        '失败时返回统一错误信封 `{ success: false, code, message, errors? }`。',
        '',
        '登录/注册等认证接口由 better-auth 提供，挂在 `/api/auth/*` 下，返回格式见 better-auth 文档，',
        '也不套上面的错误信封；Swagger 里只能看到业务接口。',
        '',
        '鉴权方式：会话 Cookie `nnfs.session_token`（HttpOnly），浏览器侧由前端的 `/api/*` 同源转发携带。',
      ].join('\n'),
    )
    .setVersion('0.1.0')
    .addCookieAuth('nnfs.session_token', { type: 'apiKey', in: 'cookie' }, 'session')
    .build();

  // cleanupOpenApiDoc：把 nestjs-zod 生成的 zod schema 修成合法的 OpenAPI（清掉 $schema 等）。
  const document = cleanupOpenApiDoc(SwaggerModule.createDocument(app, config));
  SwaggerModule.setup(`${API_PREFIX}/docs`, app, document, {
    swaggerOptions: { persistAuthorization: true, withCredentials: true },
  });
  new Logger('Bootstrap').log(`Swagger 文档：http://localhost:5050/${API_PREFIX}/docs`);
}
