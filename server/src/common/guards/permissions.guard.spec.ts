/**
 * PermissionsGuard 的单元测试：用假的 Reflector / ExecutionContext 覆盖
 * 「没声明权限」「权限够」「权限不够」「压根没登录」四种分支。
 */
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS, type PermissionCode } from '@nnfs/shared';
import { describe, expect, it } from 'vitest';

import { PERMISSIONS_KEY, type RequestUser } from '../decorators/index.js';
import { PermissionsGuard } from './permissions.guard.js';

function createContext(user?: Partial<RequestUser>): ExecutionContext {
  const request = { user };
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function createGuard(required?: PermissionCode[]): PermissionsGuard {
  const reflector = {
    getAllAndOverride: (key: string) => (key === PERMISSIONS_KEY ? required : undefined),
  } as unknown as Reflector;
  return new PermissionsGuard(reflector);
}

describe('PermissionsGuard', () => {
  it('没有声明 @RequirePermissions 时，登录即可通过', () => {
    expect(createGuard().canActivate(createContext())).toBe(true);
    expect(createGuard([]).canActivate(createContext())).toBe(true);
  });

  it('权限点齐全时通过', () => {
    const guard = createGuard([PERMISSIONS.USER_READ]);
    const context = createContext({ permissions: [PERMISSIONS.USER_READ, PERMISSIONS.USER_UPDATE] });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('缺权限时抛 403，并把缺的权限点写进提示', () => {
    const guard = createGuard([PERMISSIONS.USER_READ, PERMISSIONS.USER_DELETE]);
    const context = createContext({ permissions: [PERMISSIONS.USER_READ] });

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context)).toThrow('缺少权限：user:delete');
  });

  it('未登录（request.user 为空）时按「一个权限都没有」处理', () => {
    const guard = createGuard([PERMISSIONS.USER_READ]);
    expect(() => guard.canActivate(createContext())).toThrow(ForbiddenException);
  });

  it('权限列表为空、但接口不要求权限时依然放行', () => {
    expect(createGuard().canActivate(createContext({ permissions: [] }))).toBe(true);
  });
});
