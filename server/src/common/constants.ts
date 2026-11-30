/**
 * 接口路径常量。
 *
 * 抽出来的原因：Nest 的全局前缀、better-auth 的 basePath、e2e 测试里的路径
 * 必须是同一个值 —— 任何一处写错都会变成「本地 curl 通、测试 404」这类怪问题。
 */

/** 业务接口的全局前缀（`app.setGlobalPrefix`）。 */
export const API_PREFIX = 'api';

/** better-auth 挂载点（含全局前缀），它自己按完整路径匹配。 */
export const AUTH_BASE_PATH = `/${API_PREFIX}/auth`;

/** 只拦截认证接口的正则：`/api/auth` 本身、`/api/auth/xxx`、带 query 的都算。 */
export const AUTH_PATH_PATTERN = new RegExp(`^${AUTH_BASE_PATH}(?:/|$|\\?)`);
