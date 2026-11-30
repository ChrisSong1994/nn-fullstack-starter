/**
 * 访问日志里请求参数的脱敏与截断。
 *
 * 日志是**明文落盘**的，所以密码、token 这类东西在进日志之前就要被抹掉。
 * 判据是键名（大小写不敏感的子串匹配），不是值 —— 值看起来像不像密码没法可靠判断。
 *
 * 局限：这只能兜住「作为参数传进来的字段」。业务代码自己把密钥拼进 message
 * （`logger.log(\`token=${token}\`)`）时它无能为力，那种情况只能靠 review。
 */
import { MAX_DEPTH, MAX_PARAMS_LENGTH, SENSITIVE_KEYWORDS } from './logger.constants.js';

function redact(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return '[too deep]';
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const sensitive = SENSITIVE_KEYWORDS.some((keyword) => key.toLowerCase().includes(keyword));
      out[key] = sensitive ? '[redacted]' : redact(item, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * 序列化一段参数（query / body）。
 *
 * 空对象、非对象、`null` 都返回 `undefined` —— 免得日志里出现一堆没有信息量的 `{}`。
 */
export function serializeParams(part: unknown): string | undefined {
  if (!part || typeof part !== 'object') return undefined;
  if (Object.keys(part).length === 0) return undefined;

  const text = JSON.stringify(redact(part, 0));
  return text.length > MAX_PARAMS_LENGTH
    ? `${text.slice(0, MAX_PARAMS_LENGTH)}...[truncated]`
    : text;
}
