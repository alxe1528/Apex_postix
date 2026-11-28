import { describe, expect, it } from 'vitest';
import { fail, ok, traceId } from '../src/http';

describe('统一响应信封助手', () => {
	it('ok() 返回统一成功信封', () => {
		const result = ok({ env: 'local' }, 'trace-1');
		expect(result).toEqual({ ok: true, data: { env: 'local' }, traceId: 'trace-1' });
	});

	it('fail() 返回统一错误信封', () => {
		const result = fail('NOT_FOUND', 'missing', 'trace-2');
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.code).toBe('NOT_FOUND');
			expect(result.error.message).toBe('missing');
			expect(result.traceId).toBe('trace-2');
		}
	});

	it('traceId() 生成 uuid 格式', () => {
		expect(traceId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
	});
});
