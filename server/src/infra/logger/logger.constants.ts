/**
 * 日志中间件的常量与纯函数。
 *
 * 单独抽出来是为了让它们能被单测直接覆盖（见 `redact.spec.ts`），中间件本身只留编排逻辑。
 */

/** 键名命中即整值替换成 `[redacted]`（小写比较）。 */
export const SENSITIVE_KEYWORDS = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'authorization',
  'authentication',
  'cookie',
  'apikey',
  'api_key',
  'accesskey',
  'credit',
  'credential',
];

/** 序列化后的参数超过这个长度就截断，别让一个大请求体把日志写爆。 */
export const MAX_PARAMS_LENGTH = 2000;

/** 递归深度上限，防循环引用把 `JSON.stringify` 干爆。 */
export const MAX_DEPTH = 4;

/** 入站 `X-Request-Id` 只接受这种形状，避免被塞进长字符串/换行污染日志。 */
export const INBOUND_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
