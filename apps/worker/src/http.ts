import type { ApiErr, ApiOk } from '@postix/shared';

/** 生成请求追踪 ID */
export function traceId(): string {
	return crypto.randomUUID();
}

/** 构造统一成功信封 */
export function ok<T>(data: T, existingTraceId?: string): ApiOk<T> {
	return { ok: true, data, traceId: existingTraceId ?? traceId() };
}

/** 构造统一错误信封 */
export function fail(code: string, message: string, existingTraceId?: string): ApiErr {
	return { ok: false, error: { code, message }, traceId: existingTraceId ?? traceId() };
}
