import { SetMetadata } from '@nestjs/common';

import type { PermissionCode } from '@nnfs/shared';

export const PERMISSIONS_KEY = 'nnfs:permissions';

/**
 * 声明访问该接口所需的权限点（全部满足才放行）。
 *
 * 权限点来自 packages/shared 的目录，写错会编译报错：
 *   `@RequirePermissions(PERMISSIONS.USER_READ)`
 */
export const RequirePermissions = (...permissions: PermissionCode[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
