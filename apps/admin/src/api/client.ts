import type { ApiResponse } from '@postix/shared';
import { clearToken, loadToken } from './token';

/** 后台统一错误：携带错误码与 HTTP 状态，供 UI 判断（401 → 引导回 WK 重新进入）。 */
export class ApiRequestError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly status: number,
	) {
		super(message);
		this.name = 'ApiRequestError';
	}
}

/** 统一请求：注入 Bearer 令牌 → 解包信封 → 抛出带错误码的异常。 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
	const headers = new Headers(init?.headers);
	const token = loadToken();
	if (token) {
		headers.set('Authorization', `Bearer ${token}`);
	}

	const response = await fetch(path, { ...init, headers });
	const body = (await response.json()) as ApiResponse<T>;

	if (!body.ok) {
		if (response.status === 401) {
			// 令牌缺失/过期：清除本地令牌（M1 接入“回 WK 后台重新进入”引导弹窗）
			clearToken();
		}
		throw new ApiRequestError(body.error.code, body.error.message, response.status);
	}

	return body.data;
}
