/**
 * catalog-sync 的单元测试。
 *
 * 这些是 seed 与后台都能复用的核心写库逻辑，用一个记录调用的 prisma 桩来验证
 * 「写了哪些行」，不碰真库（真库的验证交给 e2e）。
 */
import { ALL_PERMISSIONS, DEFAULT_ROLE, PERMISSION_CATALOG, ROLES } from '@nnfs/shared';
import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '../generated/prisma/client.js';
import {
  applyRoleStringToUserRoles,
  setUserRolesInDb,
  sortRoleNames,
  syncPermissionCatalog,
} from './catalog-sync.js';

interface RoleRow {
  id: string;
  name: string;
}

/** 记录查询参数的 prisma 桩：只有用到的方法。 */
function createPrismaStub(roleRows: RoleRow[]) {
  const calls = {
    roleFindMany: [] as unknown[],
    permissionUpsert: [] as unknown[],
    permissionDeleteMany: [] as unknown[],
    userRoleDeleteMany: [] as unknown[],
    userRoleCreateMany: [] as unknown[],
    userUpdate: [] as unknown[],
  };

  const prisma = {
    role: {
      // 桩要自己按 where 过滤，否则「只取请求到的角色」这个前提就假了。
      findMany: vi.fn(async (args: { where?: { name?: { in?: string[] } } }) => {
        calls.roleFindMany.push(args);
        const wanted = args?.where?.name?.in;
        return wanted ? roleRows.filter((row) => wanted.includes(row.name)) : roleRows;
      }),
    },
    permission: {
      upsert: vi.fn(async (args: unknown) => {
        calls.permissionUpsert.push(args);
        return {};
      }),
      deleteMany: vi.fn(async (args: unknown) => {
        calls.permissionDeleteMany.push(args);
        return { count: 0 };
      }),
    },
    userRole: {
      // $transaction 的入参是 PrismaPromise（请求的 thenable），这里用普通对象占位，
      // 因为桩的 $transaction 不真的执行它们，只记录参数。
      deleteMany: vi.fn((args: unknown) => {
        calls.userRoleDeleteMany.push(args);
        return { op: 'deleteMany', args };
      }),
      createMany: vi.fn((args: unknown) => {
        calls.userRoleCreateMany.push(args);
        return { op: 'createMany', args };
      }),
    },
    user: {
      update: vi.fn((args: unknown) => {
        calls.userUpdate.push(args);
        return { op: 'update', args };
      }),
    },
    $transaction: vi.fn(async (operations: unknown[]) => operations),
  };

  return { prisma: prisma as unknown as PrismaClient, calls };
}

const ROLE_ROWS: RoleRow[] = [
  { id: 'role-super', name: ROLES.SUPER_ADMIN },
  { id: 'role-admin', name: ROLES.ADMIN },
  { id: 'role-user', name: ROLES.USER },
];

describe('sortRoleNames', () => {
  it('预置角色按目录顺序排在前面，自定义角色排后面', () => {
    expect(sortRoleNames(['zzz', ROLES.USER, ROLES.SUPER_ADMIN])).toEqual([
      ROLES.SUPER_ADMIN,
      ROLES.USER,
      'zzz',
    ]);
  });

  it('去重且不改动入参', () => {
    const input = [ROLES.ADMIN, ROLES.ADMIN, 'aaa'];
    expect(sortRoleNames(input)).toEqual([ROLES.ADMIN, 'aaa']);
    expect(input).toEqual([ROLES.ADMIN, ROLES.ADMIN, 'aaa']);
  });

  it('自定义角色之间按名字稳定排序', () => {
    expect(sortRoleNames(['b_role', 'a_role'])).toEqual(['a_role', 'b_role']);
  });
});

describe('setUserRolesInDb', () => {
  it('覆盖式写入绑定，并把排序后的角色名回写到 User.role', async () => {
    const { prisma, calls } = createPrismaStub(ROLE_ROWS);

    const normalized = await setUserRolesInDb(prisma, 'user-1', [ROLES.ADMIN, ROLES.SUPER_ADMIN]);

    expect(normalized).toEqual([ROLES.SUPER_ADMIN, ROLES.ADMIN]);
    expect(calls.userRoleDeleteMany[0]).toEqual({
      where: { userId: 'user-1', roleId: { notIn: ['role-super', 'role-admin'] } },
    });
    expect(calls.userRoleCreateMany[0]).toEqual({
      data: [
        { userId: 'user-1', roleId: 'role-super' },
        { userId: 'user-1', roleId: 'role-admin' },
      ],
      skipDuplicates: true,
    });
    expect(calls.userUpdate[0]).toEqual({
      where: { id: 'user-1' },
      data: { role: `${ROLES.SUPER_ADMIN},${ROLES.ADMIN}` },
    });
  });

  it('角色列表为空时回落到默认角色', async () => {
    const { prisma, calls } = createPrismaStub(ROLE_ROWS);

    const normalized = await setUserRolesInDb(prisma, 'user-1', []);

    expect(normalized).toEqual([DEFAULT_ROLE]);
    expect(calls.userUpdate[0]).toEqual({
      where: { id: 'user-1' },
      data: { role: DEFAULT_ROLE },
    });
  });

  it('角色不存在时抛错，且不写任何行', async () => {
    const { prisma, calls } = createPrismaStub(ROLE_ROWS);

    await expect(setUserRolesInDb(prisma, 'user-1', ['ghost'])).rejects.toThrow('角色不存在：ghost');
    expect(calls.userRoleCreateMany).toHaveLength(0);
    expect(calls.userUpdate).toHaveLength(0);
  });
});

describe('applyRoleStringToUserRoles', () => {
  it('解析 better-auth 的逗号分隔角色串，且不回写 User.role', async () => {
    const { prisma, calls } = createPrismaStub(ROLE_ROWS);

    const normalized = await applyRoleStringToUserRoles(prisma, 'user-1', ` ${ROLES.USER} , ${ROLES.ADMIN} `);

    expect(normalized).toEqual([ROLES.ADMIN, ROLES.USER]);
    expect(calls.userRoleCreateMany[0]).toEqual({
      data: [
        { userId: 'user-1', roleId: 'role-admin' },
        { userId: 'user-1', roleId: 'role-user' },
      ],
      skipDuplicates: true,
    });
    // 只对齐 UserRole，避免和 better-auth 互相回写
    expect(calls.userUpdate).toHaveLength(0);
  });

  it('角色串为空 / null 时回落到默认角色', async () => {
    const { prisma } = createPrismaStub(ROLE_ROWS);

    await expect(applyRoleStringToUserRoles(prisma, 'user-1', null)).resolves.toEqual([DEFAULT_ROLE]);
    await expect(applyRoleStringToUserRoles(prisma, 'user-1', '  ')).resolves.toEqual([DEFAULT_ROLE]);
  });
});

describe('syncPermissionCatalog', () => {
  it('逐个 upsert 目录里的权限点，并清掉目录里已经没有的', async () => {
    const { prisma, calls } = createPrismaStub(ROLE_ROWS);

    const count = await syncPermissionCatalog(prisma);

    expect(count).toBe(PERMISSION_CATALOG.length);
    expect(calls.permissionUpsert).toHaveLength(PERMISSION_CATALOG.length);
    expect(calls.permissionUpsert[0]).toMatchObject({
      where: { code: PERMISSION_CATALOG[0]!.code },
      create: { code: PERMISSION_CATALOG[0]!.code },
    });
    expect(calls.permissionDeleteMany[0]).toEqual({
      where: { code: { notIn: [...ALL_PERMISSIONS] } },
    });
  });
});
