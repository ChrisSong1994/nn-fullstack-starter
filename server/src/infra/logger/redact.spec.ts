/**
 * 访问日志脱敏的单元测试。
 *
 * 这层要是失效，密码/token 就会明文落盘 —— 属于「必须有用例钉住」的地方。
 */
import { describe, expect, it } from 'vitest';

import { MAX_PARAMS_LENGTH } from './logger.constants.js';
import { serializeParams } from './redact.js';

describe('serializeParams', () => {
  it('空对象 / 非对象 / null 都不产出内容', () => {
    expect(serializeParams({})).toBeUndefined();
    expect(serializeParams(null)).toBeUndefined();
    expect(serializeParams(undefined)).toBeUndefined();
    expect(serializeParams('plain string')).toBeUndefined();
    expect(serializeParams(42)).toBeUndefined();
  });

  it('键名命中敏感词就替换成 [redacted]（大小写不敏感、支持子串）', () => {
    const text = serializeParams({
      email: 'a@example.com',
      password: 'hunter2',
      newPassword: 'hunter3',
      Authorization: 'Bearer abc',
      access_token: 'xyz',
      apiKey: 'k',
      sessionCookie: 'c',
    });

    expect(text).toBeDefined();
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('hunter3');
    expect(text).not.toContain('Bearer abc');
    expect(text).not.toContain('xyz');
    // 非敏感字段保持原样，别把日志脱敏成没用的东西。
    expect(text).toContain('a@example.com');
    expect(text).toContain('[redacted]');
  });

  it('嵌套结构与数组里的敏感字段同样会被处理', () => {
    const text = serializeParams({
      user: { name: '张三', password: 'inner-secret' },
      items: [{ token: 'tok-1' }, { ok: true }],
    });

    expect(text).not.toContain('inner-secret');
    expect(text).not.toContain('tok-1');
    expect(text).toContain('张三');
  });

  it('超长参数被截断，不会把日志写爆', () => {
    const text = serializeParams({ keyword: 'x'.repeat(MAX_PARAMS_LENGTH * 2) });

    expect(text).toBeDefined();
    expect(text!.length).toBeLessThan(MAX_PARAMS_LENGTH + 32);
    expect(text).toContain('...[truncated]');
  });

  it('循环引用不会让 JSON.stringify 抛异常', () => {
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;

    // 深度上限把它截成 '[too deep]'，不会无限递归也不会抛。
    expect(() => serializeParams(circular)).not.toThrow();
    expect(serializeParams(circular)).toContain('[too deep]');
  });
});
