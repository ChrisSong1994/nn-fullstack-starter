/**
 * 由 DATABASE_* 拼出 PostgreSQL 连接串。
 *
 * 单独放一个不依赖 Nest / zod 的文件，是因为 Prisma CLI 也会读它
 * （prisma.config.ts），那里不能把整个 Nest 配置层拉进来。
 */

export interface DatabaseParts {
  host: string;
  port: number | string;
  user: string;
  password: string;
  name: string;
}

/** 用户名/密码里可能出现 `@` `:` `/` 等 URL 保留字符，必须转义后再拼。 */
export function buildDatabaseUrl(parts: DatabaseParts): string {
  const user = encodeURIComponent(parts.user);
  const password = encodeURIComponent(parts.password);
  return `postgresql://${user}:${password}@${parts.host}:${parts.port}/${parts.name}?schema=public`;
}

/**
 * 只接受字符串 / 数字，其余（undefined、对象…）一律当成「没填」。
 * 直接用 `String()` 会把对象变成 `[object Object]`，那种连接串只会让人查半天。
 */
function asText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/**
 * 优先用整串 DATABASE_URL；没填就用拆开的几个变量拼。
 * 两者都没有时返回 null，交给调用方报错（schema 校验会给出更清楚的提示）。
 */
export function resolveDatabaseUrl(env: Record<string, unknown>): string | null {
  const explicitUrl = asText(env.DATABASE_URL);
  if (explicitUrl) return explicitUrl;

  const host = asText(env.DATABASE_HOST);
  const user = asText(env.DATABASE_USER);
  const name = asText(env.DATABASE_NAME);
  if (!host || !user || !name) return null;

  return buildDatabaseUrl({
    host,
    port: asText(env.DATABASE_PORT) || '5432',
    user,
    password: asText(env.DATABASE_PASSWORD),
    name,
  });
}
