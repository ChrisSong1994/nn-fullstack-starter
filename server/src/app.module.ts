import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ZodValidationPipe } from 'nestjs-zod';

import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AuthGuard } from './common/guards/auth.guard.js';
import { PermissionsGuard } from './common/guards/permissions.guard.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { AppEnvModule } from './config/app-env.module.js';
import { validateEnv } from './config/env.js';
import { HealthController } from './health.controller.js';
import { LogsModule } from './infra/logs/logs.module.js';
import { MailModule } from './infra/mail/mail.module.js';
import { PrismaModule } from './infra/prisma/prisma.module.js';
import { RedisModule } from './infra/redis/redis.module.js';
import { RbacModule } from './rbac/rbac.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    // 环境变量在这里一次性校验；envFilePath 顺序 = 优先级（.env.local 覆盖 .env）。
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env.local', '.env'],
      validate: validateEnv,
    }),
    // 全局提供 AppEnvService（Prisma / Redis / Mail 等模块都依赖它读配置）。
    AppEnvModule,
    PrismaModule,
    RedisModule,
    MailModule,
    RbacModule,
    AuthModule,
    UsersModule,
    AdminModule,
    LogsModule,
  ],
  controllers: [HealthController],
  providers: [
    // 全局校验：所有 createZodDto 出来的 DTO 自动校验，并顺带产出 Swagger schema。
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    // 守卫顺序 = 注册顺序：先确认登录，再判权限。
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
