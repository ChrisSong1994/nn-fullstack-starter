import { Module } from '@nestjs/common';

import { RbacService } from './rbac.service.js';

/**
 * RBAC 基础设施。只依赖 Prisma / Redis，不依赖 Auth ——
 * 「角色变了要重建 better-auth 实例」这件事由 admin 模块协调（见 AdminModule），
 * 这样 AuthModule 可以单向依赖 RbacModule，不会形成循环。
 */
@Module({
  providers: [RbacService],
  exports: [RbacService],
})
export class RbacModule {}
