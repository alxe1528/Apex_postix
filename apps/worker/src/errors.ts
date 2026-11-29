/** 带 HTTP 状态与错误码的业务异常，由 index.ts 的 onError 统一转为错误信封。 */
export class ApiError extends Error {
	constructor(
		readonly status: ApiErrorStatus,
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = 'ApiError';
	}
}

/** 业务异常使用的 HTTP 状态码字面量集合（Hono 的 c.json 需要字面量类型）。 */
export type ApiErrorStatus = 400 | 401 | 403 | 404 | 409 | 429 | 500;

export function validationError(message: string): ApiError {
	return new ApiError(400, 'VALIDATION_FAILED', message);
}

export function unauthorizedError(message = 'Authentication required.'): ApiError {
	return new ApiError(401, 'UNAUTHORIZED', message);
}

export function forbiddenError(message = 'Access denied.'): ApiError {
	return new ApiError(403, 'PERMISSION_DENIED', message);
}

export function industryForbiddenError(message = 'You do not have access to this industry.'): ApiError {
	return new ApiError(403, 'INDUSTRY_FORBIDDEN', message);
}

export function notFoundError(message = 'Not found.'): ApiError {
	return new ApiError(404, 'NOT_FOUND', message);
}

export function conflictError(message: string): ApiError {
	return new ApiError(409, 'CONFLICT', message);
}

export function rateLimitError(message: string): ApiError {
	return new ApiError(429, 'RATE_LIMITED', message);
}
