import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { PermissionCode } from '@nnfs/shared';

/**
 * 经过 AuthGuard 之后挂在 request 上的当前用户。
 */
export interface RequestUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  emailVerified: boolean;
  /** 展开后的角色名（来自 UserRole 表，不是 User.role 字符串）。 */
  roles: string[];
  /** 展开后的权限点。 */
  permissions: PermissionCode[];
  session: {
    id: string;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
  };
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestUser => {
    const request = context.switchToHttp().getRequest<{ user?: RequestUser }>();
    if (!request.user) {
      // 说明该 handler 没被 AuthGuard 覆盖（比如标了 @Public 又要用户信息），属于写错了。
      throw new Error('当前请求没有用户信息：该接口可能是 @Public 的，或守卫未生效');
    }
    return request.user;
  },
);
