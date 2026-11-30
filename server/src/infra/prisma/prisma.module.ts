import { Global, Module } from '@nestjs/common';

import { PrismaService } from './prisma.service.js';

/** 全局模块：任何地方注入 PrismaService 都拿得到同一个连接池。 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
