/**
 * 用户管理。
 *
 * 读写的是 better-auth 的 user 表，但**角色以 UserRole 表为准**（见 RbacService）。
 * 这里有意不用 better-auth 的 admin 接口：它直接改 `User.role`，绕过我们的校验
 * （比如「不能把最后一个超管降级」这种规则它不管）。
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ROLES, type CurrentUserProfile, type PermissionCode } from '@nnfs/shared';

import { PrismaService } from '../infra/prisma/prisma.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';
import type { UserDetail, UserListItem, UserPage } from './users.types.js';

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  image: true,
  emailVerified: true,
  banned: true,
  banReason: true,
  createdAt: true,
  updatedAt: true,
  roles: { select: { role: { select: { name: true } } } },
} as const;

type UserRow = {
  id: string;
  email: string;
  name: string;
  image: string | null;
  emailVerified: boolean;
  banned: boolean | null;
  banReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  roles: { role: { name: string } }[];
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
  ) {}

  /** 当前登录用户的完整档案（前端权限 store 的唯一数据来源）。 */
  async getProfile(userId: string): Promise<CurrentUserProfile> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT });
    if (!user) throw new NotFoundException('用户不存在');
    const access = await this.rbac.getUserAccess(userId);
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        image: user.image,
        emailVerified: user.emailVerified,
        role: access.roles.join(','),
        banned: user.banned,
        banReason: user.banReason,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
      roles: access.roles,
      permissions: access.permissions as PermissionCode[],
    };
  }

  async list(query: ListUsersQueryDto): Promise<UserPage> {
    const { page, pageSize, keyword, role, status } = query;
    const mode = 'insensitive' as const;
    // 用 AND 串起来：关键词与「未封禁」各自都是 OR，直接平铺会互相覆盖。
    const where = {
      AND: [
        ...(keyword
          ? [{ OR: [{ email: { contains: keyword, mode } }, { name: { contains: keyword, mode } }] }]
          : []),
        ...(role ? [{ roles: { some: { role: { name: role } } } }] : []),
        ...(status === 'banned' ? [{ banned: true }] : []),
        ...(status === 'active' ? [{ OR: [{ banned: false }, { banned: null }] }] : []),
      ],
    };

    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { items: rows.map((row) => toListItem(row)), total, page, pageSize };
  }

  async detail(userId: string): Promise<UserDetail> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT });
    if (!user) throw new NotFoundException('用户不存在');
    const access = await this.rbac.getUserAccess(userId);
    return { ...toListItem(user), permissions: access.permissions };
  }

  async update(
    operatorId: string,
    userId: string,
    dto: UpdateUserDto,
  ): Promise<UserListItem> {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!current) throw new NotFoundException('用户不存在');

    if (dto.email && dto.email !== current.email) {
      const taken = await this.prisma.user.findUnique({
        where: { email: dto.email },
        select: { id: true },
      });
      if (taken) throw new ConflictException('该邮箱已被占用');
    }

    if (dto.banned === true) {
      if (userId === operatorId) throw new BadRequestException('不能封禁自己');
      await this.assertNotLastSuperAdmin(userId, '封禁');
    }

    const bannedChanged = dto.banned !== undefined;
    const banned = bannedChanged ? dto.banned : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: userId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          // 换邮箱要重新验证：否则改完邮箱就自动变成了「已验证」。
          ...(dto.email && dto.email !== current.email
            ? { email: dto.email, emailVerified: false }
            : {}),
          ...(bannedChanged
            ? { banned, banReason: banned ? (dto.banReason ?? '违反使用条款') : null }
            : {}),
        },
        select: USER_SELECT,
      });

      // 封禁的同时踢掉所有会话，不然他还拿着有效 cookie 继续用。
      if (banned === true) {
        await tx.session.deleteMany({ where: { userId } });
      }
      return user;
    });

    await this.rbac.invalidateUser(userId);
    return toListItem(updated);
  }

  async remove(operatorId: string, userId: string): Promise<void> {
    if (userId === operatorId) throw new BadRequestException('不能删除自己');
    await this.assertNotLastSuperAdmin(userId, '删除');

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('用户不存在');

    // session / account / user_role 都是 onDelete: Cascade，一条就够。
    await this.prisma.user.delete({ where: { id: userId } });
    await this.rbac.invalidateUser(userId);
  }

  /** 覆盖式分配角色。 */
  async assignRoles(userId: string, roleNames: readonly string[]): Promise<UserListItem> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('用户不存在');

    if (!roleNames.includes(ROLES.SUPER_ADMIN)) {
      await this.assertNotLastSuperAdmin(userId, '取消超级管理员');
    }

    await this.rbac.setUserRoles(userId, roleNames);
    return this.detailSummary(userId);
  }

  /**
   * 系统里必须至少留一个 super_admin，否则谁也进不了后台了。
   * 判定「当前要动的这个人是不是最后一个超管」。
   */
  private async assertNotLastSuperAdmin(userId: string, action: string): Promise<void> {
    const isSuperAdmin = await this.prisma.userRole.findFirst({
      where: { userId, role: { name: ROLES.SUPER_ADMIN } },
      select: { userId: true },
    });
    if (!isSuperAdmin) return;

    const remaining = await this.prisma.userRole.count({
      where: { role: { name: ROLES.SUPER_ADMIN }, userId: { not: userId } },
    });
    if (remaining === 0) {
      throw new ForbiddenException(`系统需要保留至少一个超级管理员，无法${action}`);
    }
  }

  private async detailSummary(userId: string): Promise<UserListItem> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT });
    if (!user) throw new NotFoundException('用户不存在');
    return toListItem(user);
  }
}

function toListItem(row: UserRow): UserListItem {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    image: row.image,
    emailVerified: row.emailVerified,
    banned: row.banned ?? false,
    banReason: row.banReason,
    roles: row.roles.map((item) => item.role.name).sort(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
