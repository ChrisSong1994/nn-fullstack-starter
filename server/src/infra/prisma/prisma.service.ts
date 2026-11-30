/**
 * Prisma 客户端。Prisma 7 起必须通过 driver adapter 连接（这里用 pg），
 * 连接串从 AppEnvService 取（由 DATABASE_* 拼出），不读 process.env。
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

import { AppEnvService } from '../../config/app-env.service.js';
import { PrismaClient } from '../../generated/prisma/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(env: AppEnvService) {
    const logging = env.get('DATABASE_LOGGING');
    super({
      adapter: new PrismaPg({ connectionString: env.databaseUrl }),
      log: logging ? ['query', 'warn', 'error'] : ['warn', 'error'],
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('数据库已连接');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
