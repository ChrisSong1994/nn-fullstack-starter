/**
 * 种子数据：权限点目录 + 预置角色 + 初始管理员。幂等，可重复执行。
 *
 * `prisma migrate reset` / `prisma migrate dev` 之后会自动跑它（见 prisma.config.ts）。
 *
 * 注意：这里**不用 Nest 的 DI**。seed 由 `tsx` 执行，而 esbuild 不产出
 * emitDecoratorMetadata，Nest 的构造参数注入会失效；所以同步逻辑都放在
 * src/rbac/catalog-sync.ts 这种纯函数里，两边共用。
 */
import { randomUUID } from 'node:crypto';

import { PrismaPg } from '@prisma/adapter-pg';
import { hashPassword } from 'better-auth/crypto';
import { DEFAULT_ROLE, ROLES } from '@nnfs/shared';

import { resolveDatabaseUrl } from '../src/config/database-url.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { setUserRolesInDb, syncRbacCatalog } from '../src/rbac/catalog-sync.js';

async function main(): Promise<void> {
  // `prisma db seed` 的 CWD 是 server/，和 prisma.config.ts 的假设一致。
  try {
    process.loadEnvFile('.env');
  } catch {
    // 没有 .env 时用当前进程里的环境变量。
  }

  const url = resolveDatabaseUrl(process.env);
  if (!url) {
    throw new Error('缺少数据库连接信息（DATABASE_URL 或 DATABASE_*）');
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  try {
    await syncRbacCatalog(prisma);
    console.log('✔ 权限点目录与预置角色已同步');

    const email = (process.env.ADMINISTRATOR_EMAIL ?? 'admin@example.com').toLowerCase();
    const name = process.env.ADMINISTRATOR_USER ?? 'admin';
    const password = process.env.ADMINISTRATOR_PASSWORD ?? 'admin12345';

    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });

    let userId = existing?.id;
    if (!userId) {
      userId = randomUUID();
      await prisma.user.create({
        data: {
          id: userId,
          email,
          name,
          emailVerified: true,
          // 先写成默认角色，紧接着下面会覆盖成 super_admin —— 保证 User.role 与 UserRole 一致。
          role: DEFAULT_ROLE,
        },
      });
      // better-auth 的邮箱密码账号：providerId 固定 'credential'，accountId 即 userId。
      await prisma.account.create({
        data: {
          id: randomUUID(),
          accountId: userId,
          providerId: 'credential',
          userId,
          password: await hashPassword(password),
          // session/account 的 updatedAt 没有 @updatedAt —— better-auth 自己负责写入，
          // 这里（绕过 better-auth 直接建号）就得自己填。
          updatedAt: new Date(),
        },
      });
      console.log(`✔ 已创建管理员：${email}（密码来自 ADMINISTRATOR_PASSWORD）`);
    } else {
      console.log(`• 管理员 ${email} 已存在，跳过创建（密码未改动）`);
    }

    const roles = await setUserRolesInDb(prisma, userId, [ROLES.SUPER_ADMIN]);
    console.log(`✔ ${email} 的角色：${roles.join(', ')}`);
  } finally {
    await prisma.$disconnect();
  }
}

await main();
