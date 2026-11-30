/**
 * RBAC 核心服务：权限快照、用户权限读取（带缓存）、角色分配。
 *
 * 设计要点：**数据库是权限的唯一事实来源**。
 *  - better-auth 的 access control（ac / roles）在启动时从这里读一次，改角色后由
 *    AuthService.reload() 重建；
 *  - 后端守卫每次请求走 getUserAccess（Redis 缓存 5 分钟）；
 *  - 前端只从 /api/me 拿一份展开后的权限点，不自己推导。
 */
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  toPermissionStatements,
  type PermissionCode,
  type PermissionSnapshot,
  type RoleSummary,
} from '@nnfs/shared';

import { PrismaService } from '../infra/prisma/prisma.service.js';
import { RedisService } from '../infra/redis/redis.service.js';
import {
  applyRoleStringToUserRoles,
  setUserRolesInDb,
  syncRbacCatalog,
  syncPermissionCatalog,
  syncDefaultRoles,
} from './catalog-sync.js';

/** 用户权限快照在 Redis 里的存活时间。 */
const USER_ACCESS_TTL_SECONDS = 300;
const USER_ACCESS_PREFIX = 'rbac:user:';

/** 权限点快照；字段与前端完全一致，所以直接用共享类型。 */
export type RbacPermissionSnapshot = PermissionSnapshot;

/** 角色定义（不含绑定人数统计）。 */
export type RbacRoleSnapshot = RoleSummary;

export interface RbacSnapshot {
  permissions: RbacPermissionSnapshot[];
  roles: RbacRoleSnapshot[];
  /** better-auth 的 access control 需要的 `{ resource: [action] }` 结构。 */
  statement: Record<string, string[]>;
}

export interface UserAccess {
  roles: string[];
  permissions: PermissionCode[];
}

@Injectable()
export class RbacService {
  private readonly logger = new Logger(RbacService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** 从库里读出完整快照（权限目录 + 角色及其权限）。 */
  async loadSnapshot(): Promise<RbacSnapshot> {
    let snapshot = await this.readSnapshot();

    if (snapshot.roles.length === 0) {
      // 空库（还没跑过 db:seed）时 better-auth 的 admin 插件会因为
      // 「adminRoles 不在 roles 里」直接启动失败，报错信息还看不出根因。
      // 这里顺手把目录同步一遍，让「新库起服务」不受人为步骤影响（幂等）。
      this.logger.warn('数据库里还没有角色定义，正在自动初始化 RBAC 目录…');
      await syncRbacCatalog(this.prisma);
      snapshot = await this.readSnapshot();
      this.logger.log(
        `RBAC 目录已初始化：${snapshot.permissions.length} 个权限点 / ${snapshot.roles.length} 个角色`,
      );
    }

    return snapshot;
  }

  private async readSnapshot(): Promise<RbacSnapshot> {
    const [permissions, roles] = await Promise.all([
      this.prisma.permission.findMany({ orderBy: [{ group: 'asc' }, { code: 'asc' }] }),
      this.prisma.role.findMany({
        orderBy: { createdAt: 'asc' },
        include: { permissions: { include: { permission: true } } },
      }),
    ]);

    return {
      permissions: permissions.map((permission) => ({
        code: permission.code as PermissionCode,
        resource: permission.resource,
        action: permission.action,
        group: permission.group,
        description: permission.description,
      })),
      roles: roles.map((role) => ({
        name: role.name,
        displayName: role.displayName,
        description: role.description,
        isSystem: role.isSystem,
        permissions: role.permissions.map((item) => item.permission.code as PermissionCode),
      })),
      // statement 必须覆盖**目录里的全部**权限点，否则角色引用到未声明的动作时
      // better-auth 会直接抛错。
      statement: toPermissionStatements(permissions.map((permission) => permission.code)),
    };
  }

  /**
   * 读某个用户的角色与权限点。
   *
   * 缓存里存的是「已展开」的结果，改角色/改角色权限时必须显式失效，
   * 否则最长 5 分钟内权限还是旧的。
   */
  async getUserAccess(userId: string): Promise<UserAccess> {
    const cacheKey = `${USER_ACCESS_PREFIX}${userId}`;
    const cached = await this.redis.getJson<UserAccess>(cacheKey);
    if (cached) return cached;

    const rows = await this.prisma.userRole.findMany({
      where: { userId },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });

    const roles = rows.map((row) => row.role.name);
    const permissions = [
      ...new Set(rows.flatMap((row) => row.role.permissions.map((item) => item.permission.code))),
    ].sort() as PermissionCode[];

    const access: UserAccess = { roles: roles.sort(), permissions };
    await this.redis.setJson(cacheKey, access, USER_ACCESS_TTL_SECONDS);
    return access;
  }

  /** 覆盖式设置用户角色；同时刷新 better-auth 的 User.role 镜像并失效缓存。 */
  async setUserRoles(userId: string, roleNames: readonly string[]): Promise<string[]> {
    await this.assertRolesExist(roleNames);
    const normalized = await setUserRolesInDb(this.prisma, userId, roleNames);
    await this.invalidateUser(userId);
    return normalized;
  }

  /**
   * better-auth 自己改了 `User.role`（admin 插件接口 / 外部直接改库）时，
   * 把 UserRole 表对齐。不写 User.role，避免无意义的回写与递归。
   */
  async syncUserRolesFromRoleString(
    userId: string,
    roleString: string | null | undefined,
  ): Promise<void> {
    await applyRoleStringToUserRoles(this.prisma, userId, roleString);
    await this.invalidateUser(userId);
  }

  async assertRolesExist(roleNames: readonly string[]): Promise<void> {
    if (roleNames.length === 0) return;
    const found = await this.prisma.role.findMany({
      where: { name: { in: [...new Set(roleNames)] } },
      select: { name: true },
    });
    const missing = [...new Set(roleNames)].filter(
      (name) => !found.some((role) => role.name === name),
    );
    if (missing.length > 0) {
      throw new BadRequestException(`角色不存在：${missing.join(', ')}`);
    }
  }

  async invalidateUser(userId: string): Promise<void> {
    await this.redis.del(`${USER_ACCESS_PREFIX}${userId}`);
  }

  /**
   * 角色定义变化后，**所有**用户的权限快照都可能变，整体清掉。
   * 用户量大了可以改成按角色维护索引，当前规模没必要。
   */
  async invalidateAllUsers(): Promise<number> {
    const removed = await this.redis.delByPrefix(USER_ACCESS_PREFIX);
    this.logger.log(`已清理 ${removed} 条用户权限缓存`);
    return removed;
  }

  // ── 与 seed 共用的同步入口（幂等，可在后台手动触发）───────────────────────
  async syncCatalog(): Promise<void> {
    await syncRbacCatalog(this.prisma);
    await this.invalidateAllUsers();
  }

  async syncPermissions(): Promise<number> {
    const count = await syncPermissionCatalog(this.prisma);
    this.logger.log(`权限目录已同步：${count} 个权限点`);
    return count;
  }

  async syncRoles(): Promise<number> {
    const count = await syncDefaultRoles(this.prisma);
    await this.invalidateAllUsers();
    this.logger.log(`预置角色已同步：${count} 个`);
    return count;
  }
}
