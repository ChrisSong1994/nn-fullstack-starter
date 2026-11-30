/**
 * Prisma CLI 配置（Prisma 7 起 schema.prisma 不再带 datasource.url）。
 *
 * ★ Prisma CLI **不会**自动读 .env（源码里写死了 dotenv: false），所以这里手动
 *   loadEnvFile；Node 20.12+ 自带该 API，不需要 dotenv 依赖。
 */
import { defineConfig } from 'prisma/config';

import { resolveDatabaseUrl } from './src/config/database-url.js';

try {
  process.loadEnvFile('.env');
} catch {
  // 没有 .env（例如 CI 里只注入环境变量）时忽略，下面的校验会给出明确报错。
}

const url = resolveDatabaseUrl(process.env);
if (!url) {
  throw new Error(
    '缺少数据库连接信息：请设置 DATABASE_URL，或同时设置 DATABASE_HOST / DATABASE_USER / DATABASE_NAME',
  );
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // `prisma migrate reset` / `dev` 之后自动灌种子数据。
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url,
  },
});
