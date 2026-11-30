/**
 * 角色的增删改查。
 *
 * 每次变更都要做三件事，缺一不可：
 *  1) 落库（Role / RolePermission）；
 *  2) 清掉所有用户的权限缓存 —— 否则守卫最长 5 分钟还认旧权限；
 *  3) 重建 better-auth 实例 —— 它的 access control 是建实例时固化的。
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ROLES,
  type PermissionCode,
  type PermissionGroup,
  type RoleListItem,
} from '@nnfs/shared';

import { AuthService } from '../auth/auth.service.js';
import { PrismaService } from '../infra/prisma/prisma.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { CreateRoleDto, UpdateRoleDto } from '../rbac/dto/role.dto.js';

/** 返回类型定义在 `@nnfs/shared`（前端表格用同一份），这里转出方便控制器 import。 */
export type { PermissionGroup, RoleListItem };

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly auth: AuthService,
  ) {}

  async list(): Promise<RoleListItem[]> {
    const [snapshot, counts] = await Promise.all([
      this.rbac.loadSnapshot(),
      this.prisma.userRole.groupBy({ by: ['roleId'], _count: { _all: true } }),
    ]);
    const roles = await this.prisma.role.findMany({ select: { id: true, name: true } });
    const countByName = new Map(
      roles.map((role) => [
        role.name,
        counts.find((item) => item.roleId === role.id)?._count._all ?? 0,
      ]),
    );
    return snapshot.roles.map((role) => ({
      ...role,
      userCount: countByName.get(role.name) ?? 0,
    }));
  }

  /** 权限点目录，按 group 分组，给后台的权限勾选面板用。 */
  async permissionGroups(): Promise<PermissionGroup[]> {
    const { permissions } = await this.rbac.loadSnapshot();
    const groups: PermissionGroup[] = [];
    for (const permission of permissions) {
      const found = groups.find((item) => item.group === permission.group);
      if (found) found.permissions.push(permission);
      else groups.push({ group: permission.group, permissions: [permission] });
    }
    return groups;
  }

  async create(dto: CreateRoleDto): Promise<RoleListItem> {
    const existing = await this.prisma.role.findUnique({
      where: { name: dto.name },
      select: { id: true },
    });
    if (existing) throw new BadRequestException(`角色标识已存在：${dto.name}`);

    await this.prisma.role.create({
      data: {
        name: dto.name,
        displayName: dto.displayName,
        description: dto.description,
        isSystem: false,
        permissions: {
          create: await this.permissionIdRows(dto.permissions),
        },
      },
    });

    await this.afterRoleChanged();
    return this.requireRole(dto.name);
  }

  async update(name: string, dto: UpdateRoleDto): Promise<RoleListItem> {
    const role = await this.requireRoleRow(name);
    if (role.name === ROLES.SUPER_ADMIN && dto.permissions) {
      throw new ForbiddenException('超级管理员的权限是全部权限，不可修改');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.role.update({
        where: { id: role.id },
        data: {
          ...(dto.displayName !== undefined ? { displayName: dto.displayName } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
        },
      });

      if (dto.permissions) {
        const rows = await this.permissionIdRows(dto.permissions);
        await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
        await tx.rolePermission.createMany({
          data: rows.map((row) => ({ roleId: role.id, ...row })),
          skipDuplicates: true,
        });
      }
    });

    await this.afterRoleChanged();
    return this.requireRole(name);
  }

  async remove(name: string): Promise<void> {
    const role = await this.requireRoleRow(name);
    if (role.isSystem) {
      throw new ForbiddenException('系统预置角色不可删除');
    }
    const userCount = await this.prisma.userRole.count({ where: { roleId: role.id } });
    if (userCount > 0) {
      throw new BadRequestException(`还有 ${userCount} 个用户绑定了该角色，请先解除绑定`);
    }

    await this.prisma.role.delete({ where: { id: role.id } });
    await this.afterRoleChanged();
  }

  /** 缓存失效 + better-auth 重建。 */
  private async afterRoleChanged(): Promise<void> {
    await this.rbac.invalidateAllUsers();
    await this.auth.reload();
  }

  private async requireRoleRow(name: string): Promise<{ id: string; name: string; isSystem: boolean }> {
    const role = await this.prisma.role.findUnique({
      where: { name },
      select: { id: true, name: true, isSystem: true },
    });
    if (!role) throw new NotFoundException(`角色不存在：${name}`);
    return role;
  }

  private async requireRole(name: string): Promise<RoleListItem> {
    const all = await this.list();
    const role = all.find((item) => item.name === name);
    if (!role) throw new NotFoundException(`角色不存在：${name}`);
    return role;
  }

  /** 权限 code -> `{ permissionId }`，顺带校验 code 是否都在目录里。 */
  private async permissionIdRows(codes: readonly PermissionCode[]): Promise<{ permissionId: string }[]> {
    const unique = [...new Set(codes)];
    if (unique.length === 0) return [];
    const found = await this.prisma.permission.findMany({
      where: { code: { in: unique } },
      select: { id: true, code: true },
    });
    const missing = unique.filter((code) => !found.some((item) => item.code === code));
    if (missing.length > 0) {
      throw new BadRequestException(`未知权限点：${missing.join(', ')}`);
    }
    return found.map((item) => ({ permissionId: item.id }));
  }
}
