/**
 * better-auth 实例的持有者。
 *
 * 实例放在一个可替换的 ref 里：后台改完角色权限后调用 `reload()` 就地重建，
 * 已挂到 express 上的 handler 是转发的，所以不需要重启进程。
 */
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { IncomingHttpHeaders } from 'node:http';

import { AppEnvService } from '../config/app-env.service.js';
import { MailService } from '../infra/mail/mail.service.js';
import { PrismaService } from '../infra/prisma/prisma.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import { buildAuth, type AuthNodeHandler, type BuiltAuth } from './auth.factory.js';

export interface SessionResult {
  session: {
    id: string;
    userId: string;
    expiresAt: Date;
    ipAddress?: string | null;
    userAgent?: string | null;
  };
  user: {
    id: string;
    email: string;
    name: string;
    image?: string | null;
    emailVerified: boolean;
  };
}

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private instance: { auth: BuiltAuth; handler: AuthNodeHandler } | null = null;
  private reloading: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly env: AppEnvService,
    private readonly rbac: RbacService,
    private readonly mail: MailService,
  ) {}

  /** 启动时先建一次；此后由 reload() 负责更新。 */
  async onModuleInit(): Promise<void> {
    await this.reload();
  }

  /** 从数据库重建实例（角色/权限变更后调用）。 */
  async reload(): Promise<void> {
    // 并发调用时复用同一次重建，避免同时建出多个实例。
    if (this.reloading) return this.reloading;
    this.reloading = (async () => {
      const snapshot = await this.rbac.loadSnapshot();
      this.instance = buildAuth({
        prisma: this.prisma,
        env: this.env,
        mail: this.mail,
        snapshot,
        onRoleStringChanged: (userId, roleString) =>
          this.rbac.syncUserRolesFromRoleString(userId, roleString),
      });
      this.logger.log(
        `better-auth 已就绪：${snapshot.roles.length} 个角色 / ${snapshot.permissions.length} 个权限点`,
      );
    })();
    try {
      await this.reloading;
    } finally {
      this.reloading = null;
    }
  }

  /**
   * 给 main.ts 用的原生 handler。
   * 通过箭头函数转发，这样 reload 之后旧引用仍然可用。
   */
  get handler(): AuthNodeHandler {
    return (req, res) => {
      const current = this.requireInstance();
      current.handler(req, res);
    };
  }

  get auth(): BuiltAuth {
    return this.requireInstance().auth;
  }

  /** 用请求头取会话；未登录返回 null（不抛错，交给守卫决定）。 */
  async getSession(headers: IncomingHttpHeaders): Promise<SessionResult | null> {
    const result = await this.auth.api.getSession({ headers: fromNodeHeaders(headers) });
    if (!result) return null;
    return result as unknown as SessionResult;
  }

  private requireInstance(): { auth: BuiltAuth; handler: AuthNodeHandler } {
    if (!this.instance) {
      // onModuleInit 里已经建过；走到这里说明有人绕过了 Nest 生命周期。
      throw new Error('better-auth 实例尚未初始化');
    }
    return this.instance;
  }
}
