/**
 * 权限守卫：只认 @RequirePermissions() 声明的权限点。
 *
 * 必须排在 AuthGuard 之后（APP_GUARD 的注册顺序就是执行顺序），
 * 否则 request.user 还没被填上。
 */
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermissions, type PermissionCode } from '@nnfs/shared';
import type { Request } from 'express';

import { PERMISSIONS_KEY, type RequestUser } from '../decorators/index.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<PermissionCode[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    // 没声明权限点 = 登录即可访问。
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const granted = request.user?.permissions ?? [];
    if (!hasPermissions(granted, required)) {
      const missing = required.filter((code) => !granted.includes(code));
      throw new ForbiddenException(`缺少权限：${missing.join(', ')}`);
    }
    return true;
  }
}
