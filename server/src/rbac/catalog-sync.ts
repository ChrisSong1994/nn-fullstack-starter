/**
 * 权限目录 / 角色 / 用户角色的**纯函数**数据库同步逻辑。
 *
 * 之所以不放在 RbacService 里：prisma/seed.ts 需要用到同一套逻辑，
 * 而 seed 是 `tsx` 跑的脚本（esbuild 不产出 emitDecoratorMetadata，装不起 Nest 的 DI）。
 * 这里只依赖 PrismaClient 与 @nnfs/shared，两边都能用。
 */
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE,
  DEFAULT_ROLES,
  PERMISSION_CATALOG,
  ROLES,
} from '@nnfs/shared';

import type { PrismaClient } from '../generated/prisma/client.js';

/** 把 packages/shared 的权限点目录写进 Permission 表（幂等）。 */
export async function syncPermissionCatalog(prisma: PrismaClient): Promise<number> {
  for (const permission of PERMISSION_CATALOG) {
    await prisma.permission.upsert({
      where: { code: permission.code },
      create: {
        code: permission.code,
        resource: permission.resource,
        action: permission.action,
        group: permission.group,
        description: permission.description,
      },
      update: {
        resource: permission.resource,
        action: permission.action,
        group: permission.group,
        description: permission.description,
      },
    });
  }

  // 目录里已经删掉的权限点，库里也不该留着（关联的 role_permission 会级联删除）。
  await prisma.permission.deleteMany({
    where: { code: { notIn: [...ALL_PERMISSIONS] } },
  });

  return PERMISSION_CATALOG.length;
}

/**
 * 预置角色同步（幂等）。
 *
 * 语义上区分两种预置角色：
 *  - `super_admin`：永远是「全部权限」，每次同步都对齐（少权限等于把自己锁在门外）；
 *  - 其他预置角色：只在**首次创建**时写入默认权限，之后不再覆盖 ——
 *    否则后台里对 admin 的权限调整会被下一次 seed 抹掉。
 */
export async function syncDefaultRoles(prisma: PrismaClient): Promise<number> {
  for (const role of DEFAULT_ROLES) {
    const existing = await prisma.role.findUnique({ where: { name: role.name } });

    const record = await prisma.role.upsert({
      where: { name: role.name },
      create: {
        name: role.name,
        displayName: role.displayName,
        description: role.description,
        isSystem: role.isSystem,
      },
      update: {
        displayName: role.displayName,
        description: role.description,
        isSystem: role.isSystem,
      },
    });

    const shouldSyncPermissions = !existing || role.name === ROLES.SUPER_ADMIN;
    if (!shouldSyncPermissions) continue;

    const codes = role.permissions.length > 0 ? [...role.permissions] : [];
    const permissions =
      codes.length > 0
        ? await prisma.permission.findMany({ where: { code: { in: codes } }, select: { id: true } })
        : [];

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({
        where: { roleId: record.id, permissionId: { notIn: permissions.map((item) => item.id) } },
      }),
      prisma.rolePermission.createMany({
        data: permissions.map((item) => ({ roleId: record.id, permissionId: item.id })),
        skipDuplicates: true,
      }),
    ]);
  }

  return DEFAULT_ROLES.length;
}

/** 一次性把目录与预置角色都同步好。 */
export async function syncRbacCatalog(prisma: PrismaClient): Promise<void> {
  await syncPermissionCatalog(prisma);
  await syncDefaultRoles(prisma);
}

/**
 * 把角色名排序成「稳定的展示顺序」：预置角色按 DEFAULT_ROLES 的顺序在前，
 * 自定义角色按名字排在后面。保证同一个用户的角色字符串在库里是稳定的（便于 diff）。
 */
export function sortRoleNames(roleNames: readonly string[]): string[] {
  const presetOrder = DEFAULT_ROLES.map((role) => role.name as string);
  const unique = [...new Set(roleNames)];
  return unique.sort((a, b) => {
    const indexA = presetOrder.indexOf(a);
    const indexB = presetOrder.indexOf(b);
    if (indexA !== -1 && indexB !== -1) return indexA - indexB;
    if (indexA !== -1) return -1;
    if (indexB !== -1) return 1;
    return a.localeCompare(b);
  });
}

/** 角色名 -> id，顺带校验角色是否存在。 */
async function resolveRoleIds(
  prisma: PrismaClient,
  roleNames: readonly string[],
): Promise<{ roleIds: string[]; normalized: string[] }> {
  const normalized = sortRoleNames(roleNames.length > 0 ? roleNames : [DEFAULT_ROLE]);
  const roles = await prisma.role.findMany({
    where: { name: { in: normalized } },
    select: { id: true, name: true },
  });

  const missing = normalized.filter((name) => !roles.some((role) => role.name === name));
  if (missing.length > 0) {
    throw new Error(`角色不存在：${missing.join(', ')}`);
  }

  return { roleIds: roles.map((role) => role.id), normalized };
}

/**
 * 覆盖式设置用户角色：写 UserRole 表，并把结果同步到 better-auth 的
 * User.role 字段（逗号分隔字符串）。
 *
 * UserRole 是权限判定的唯一依据；User.role 只是给 better-auth 的 admin 插件看的镜像。
 */
export async function setUserRolesInDb(
  prisma: PrismaClient,
  userId: string,
  roleNames: readonly string[],
): Promise<string[]> {
  const { roleIds, normalized } = await resolveRoleIds(prisma, roleNames);

  await prisma.$transaction([
    prisma.userRole.deleteMany({ where: { userId, roleId: { notIn: roleIds } } }),
    prisma.userRole.createMany({
      data: roleIds.map((roleId) => ({ userId, roleId })),
      skipDuplicates: true,
    }),
    prisma.user.update({ where: { id: userId }, data: { role: normalized.join(',') } }),
  ]);

  return normalized;
}

/**
 * 只回写 UserRole（不改 User.role）。
 *
 * 用于 better-auth 自己改了 `User.role` 之后的同步（admin 插件的 setRole 接口、
 * 或者外部直接改库），保证两条路径最终一致。
 */
export async function applyRoleStringToUserRoles(
  prisma: PrismaClient,
  userId: string,
  roleString: string | null | undefined,
): Promise<string[]> {
  const names = (roleString ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const { roleIds, normalized } = await resolveRoleIds(prisma, names);

  await prisma.$transaction([
    prisma.userRole.deleteMany({ where: { userId, roleId: { notIn: roleIds } } }),
    prisma.userRole.createMany({
      data: roleIds.map((roleId) => ({ userId, roleId })),
      skipDuplicates: true,
    }),
  ]);

  return normalized;
}
