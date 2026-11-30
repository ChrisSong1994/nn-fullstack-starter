/**
 * better-auth 实例工厂。
 *
 * 单独抽成纯函数（不依赖 Nest DI）的原因：实例需要在**运行时重建**——
 * 后台改完角色权限要立刻生效，而 better-auth 的 access control 是在建实例时
 * 一次性固化的。AuthService 负责在需要时调用它重建，并把旧的 handler 换掉。
 */
import { betterAuth } from 'better-auth';
import type { BetterAuthOptions } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { toNodeHandler } from 'better-auth/node';
import { createAccessControl } from 'better-auth/plugins/access';
import { admin } from 'better-auth/plugins/admin';
import { ROLES, toPermissionStatements } from '@nnfs/shared';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { AppEnvService } from '../config/app-env.service.js';
import { AUTH_BASE_PATH } from '../common/constants.js';
import type { PrismaService } from '../infra/prisma/prisma.service.js';
import type { MailService } from '../infra/mail/mail.service.js';
import type { RbacSnapshot } from '../rbac/rbac.service.js';

export interface AuthFactoryConfig {
  prisma: PrismaService;
  env: AppEnvService;
  mail: MailService;
  snapshot: RbacSnapshot;
  /** better-auth 自己把 User.role 改掉之后的回调（用来对齐 UserRole 表）。 */
  onRoleStringChanged: (userId: string, roleString: string | null | undefined) => Promise<void>;
}

/** 验证邮件 / 重置密码链接的有效期（秒）。 */
const EMAIL_TOKEN_TTL_SECONDS = 60 * 60;

/**
 * better-auth 的 user.role 在多角色场景下是逗号分隔字符串；类型上它被推成联合
 * 字面量，这里统一收成 string（非字符串就当作「没给」）。
 */
function asRoleString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * 构造 better-auth 的配置对象。
 *
 * 用 `satisfies BetterAuthOptions` 而不是标注成 `: BetterAuthOptions`：satisfies
 * 在校验字段的同时保留字面量类型（`sameSite: 'lax'` 不会退化成 `string`），并且
 * 会给对象里的回调提供上下文类型（否则 `sendResetPassword` 的参数会是隐式 any）。
 */
function buildAuthOptions(config: AuthFactoryConfig) {
  const { prisma, env, mail, snapshot, onRoleStringChanged } = config;

  // access control 的 statement 取「目录里的全部权限点」，
  // 每个角色再从中挑自己那一份 —— 这样自定义角色也能用上任意权限点。
  const ac = createAccessControl(snapshot.statement);
  const roles = Object.fromEntries(
    snapshot.roles.map((role) => [role.name, ac.newRole(toPermissionStatements(role.permissions))]),
  );

  return {
    appName: 'nnfs',
    baseURL: env.get('BACKEND_URL'),
    basePath: AUTH_BASE_PATH,
    secret: env.get('BETTER_AUTH_SECRET'),
    trustedOrigins: env.trustedOrigins,

    database: prismaAdapter(prisma, { provider: 'postgresql' }),

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: env.get('AUTH_REQUIRE_EMAIL_VERIFICATION'),
      minPasswordLength: 8,
      maxPasswordLength: 64,
      resetPasswordTokenExpiresIn: EMAIL_TOKEN_TTL_SECONDS,
      sendResetPassword: async ({ user, token }) => {
        await mail.sendResetPassword({
          to: user.email,
          name: user.name,
          token,
          expiresInMinutes: EMAIL_TOKEN_TTL_SECONDS / 60,
        });
      },
      onPasswordReset: async ({ user }) => {
        // 改完密码把该用户的所有会话踢掉，避免旧设备继续持有登录态。
        await prisma.session.deleteMany({ where: { userId: user.id } });
      },
    },

    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: EMAIL_TOKEN_TTL_SECONDS,
      sendVerificationEmail: async ({ user, token }) => {
        await mail.sendVerifyEmail({
          to: user.email,
          name: user.name,
          token,
          expiresInMinutes: EMAIL_TOKEN_TTL_SECONDS / 60,
        });
      },
    },

    session: {
      expiresIn: env.get('AUTH_SESSION_EXPIRES_IN'),
      updateAge: env.get('AUTH_SESSION_UPDATE_AGE'),
      freshAge: env.get('AUTH_SESSION_FRESH_AGE'),
      // 会话写进签名 cookie，getSession 在 60 秒内不再打库。
      cookieCache: { enabled: true, maxAge: 60 },
    },

    user: {
      // 资料修改走我们自己的接口；这里只声明 additionalFields 留白，
      // 避免 better-auth 默认的 update-user 接口改到我们没校验的字段。
      additionalFields: {},
    },

    advanced: {
      cookiePrefix: 'nnfs',
      useSecureCookies: env.get('AUTH_COOKIE_SECURE'),
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      },
    },

    plugins: [
      admin({
        ac,
        roles,
        defaultRole: ROLES.USER,
        adminRoles: [ROLES.SUPER_ADMIN, ROLES.ADMIN],
        bannedUserMessage: '账号已被禁用，请联系管理员',
      }),
    ],

    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            // 新注册用户按 defaultRole 落 UserRole 表；
            // better-auth 已经把 User.role 写成了 defaultRole。
            await onRoleStringChanged(user.id, asRoleString(user.role) ?? ROLES.USER);
          },
        },
        update: {
          after: async (user) => {
            // admin 插件的 setRole / ban 接口走的是 user.update，
            // 这里把角色字符串回灌到 UserRole，保证两条路径一致。
            const role = asRoleString(user.role);
            if (role !== undefined) {
              await onRoleStringChanged(user.id, role);
            }
          },
        },
      },
    },
  } satisfies BetterAuthOptions;
}

/**
 * better-auth 实例。
 *
 * 注意不要给这个函数写显式返回类型：`betterAuth` 是泛型的
 * （`<Options extends BetterAuthOptions>`），而具体 options 实例化出来的
 * `Auth<{...}>` 并不 assignable 给 `Auth<BetterAuthOptions>`（adapter 等字段逆变），
 * 一旦标注成 `ReturnType<typeof betterAuth>` 反而会报赋值错误。
 * 顺带一提，实例类型内部引用了 better-auth 自带的那份 zod，所以本项目关掉了
 * `declaration`（见 tsconfig.json），否则生成 .d.ts 时会报「类型不可命名 TS2883」。
 */
export function createAuth(config: AuthFactoryConfig) {
  return betterAuth(buildAuthOptions(config));
}

/** better-auth 实例的类型。 */
export type BuiltAuth = ReturnType<typeof createAuth>;

/** 挂到 express 上的原生 handler（better-auth 是 Web 标准 handler，需要转换）。 */
export type AuthNodeHandler = (req: IncomingMessage, res: ServerResponse) => void;

export function buildAuth(config: AuthFactoryConfig): {
  auth: BuiltAuth;
  handler: AuthNodeHandler;
} {
  const auth = createAuth(config);
  return { auth, handler: toNodeHandler(auth) };
}
