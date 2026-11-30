import { Global, Module } from '@nestjs/common';

import { AppEnvService } from './app-env.service.js';

/**
 * 全局暴露 AppEnvService。
 *
 * 单独抽成一个 @Global 模块的原因：PrismaService、Redis、Mail 等基础模块都要读
 * 环境变量，而「根模块里的 provider」对其它模块是不可见的（Nest 的可见性只向外，
 * 不向内），所以必须由一个被 import 的全局模块导出。
 */
@Global()
@Module({
  providers: [AppEnvService],
  exports: [AppEnvService],
})
export class AppEnvModule {}
