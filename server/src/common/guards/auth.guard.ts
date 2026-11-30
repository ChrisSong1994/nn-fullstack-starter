/**
 * 全局登录守卫：默认所有接口都需要登录，靠 @Public() 显式开口子。
 *
 * 通过后把用户（含展开的角色与权限点）挂到 request.user 上，
 * 后面的 PermissionsGuard 与 @CurrentUser() 都读它。
 */
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AuthService } from '../../auth/auth.service.js';
import { RbacService } from '../../rbac/rbac.service.js';
import { IS_PUBLIC_KEY, type RequestUser } from '../decorators/index.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly rbac: RbacService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const session = await this.auth.getSession(request.headers);
    if (!session) {
      throw new UnauthorizedException('未登录或登录状态已过期');
    }

    const access = await this.rbac.getUserAccess(session.user.id);
    request.user = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      image: session.user.image ?? null,
      emailVerified: session.user.emailVerified,
      roles: access.roles,
      permissions: access.permissions,
      session: {
        id: session.session.id,
        expiresAt: new Date(session.session.expiresAt),
        ipAddress: session.session.ipAddress ?? null,
        userAgent: session.session.userAgent ?? null,
      },
    };
    return true;
  }
}
