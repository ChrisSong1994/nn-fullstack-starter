import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { UsersModule } from '../users/users.module.js';
import { PermissionsController, RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';

/**
 * 后台管理接口。放在单独模块里，是为了让 RolesService 能同时依赖
 * RbacService 与 AuthService —— 若放进 RbacModule 就会和 AuthModule 形成循环依赖。
 */
@Module({
  imports: [RbacModule, AuthModule, UsersModule],
  controllers: [RolesController, PermissionsController],
  providers: [RolesService],
  exports: [RolesService],
})
export class AdminModule {}
