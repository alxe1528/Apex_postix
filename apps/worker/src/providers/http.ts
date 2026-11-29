import { ProviderError } from './types';

/** 平台调用统一超时。 */
const REQUEST_TIMEOUT_MS = 15_000;

/** 统一带超时的 fetch（AbortError → ProviderError TIMEOUT 分类）。 */
export async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
	try {
		return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
	} catch (error) {
		if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
			throw new ProviderError('Platform request timed out.', undefined, 'TIMEOUT');
		}
		throw new ProviderError(error instanceof Error ? error.message : 'Platform request failed.', undefined, 'RETRYABLE');
	}
}

/** 错误分类：cron 状态机的分支依据（401/403→AUTH，429/5xx→RETRYABLE，其余 4xx→PERMANENT）。 */
export function classifyProviderError(error: unknown): 'RETRYABLE' | 'AUTH' | 'PERMANENT' | 'TIMEOUT' {
	if (error instanceof ProviderError) {
		if (error.kind) {
			return error.kind;
		}
		if (error.status === 401 || error.status === 403) {
			return 'AUTH';
		}
		if (error.status === 429 || (error.status !== undefined && error.status >= 500)) {
			return 'RETRYABLE';
		}
		return 'PERMANENT';
	}
	return 'RETRYABLE';
}

export function describeError(payload: unknown): string {
	if (payload && typeof payload === 'object' && 'error_description' in payload) {
		return String((payload as Record<string, unknown>).error_description);
	}
	if (payload && typeof payload === 'object' && 'detail' in payload) {
		return String((payload as Record<string, unknown>).detail);
	}
	if (payload && typeof payload === 'object' && 'message' in payload) {
		return String((payload as Record<string, unknown>).message);
	}
	return 'unknown error';
}
