import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../context';
import { forbiddenError, unauthorizedError } from '../errors';
import { verifyCrossToken } from '../auth/cross-token';
import { assertDeploymentAllowsIndustry, resolveIndustryScope } from '../auth/industry-scope';
import { traceId as newTraceId } from '../http';

/** 请求级追踪：一条请求内所有响应/审计共用同一 traceId。 */
export function traceIdMiddleware(): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		c.set('traceId', newTraceId());
		await next();
	};
}

/** 验签中间件：Authorization: Bearer <cross-token> → c.set('crossToken', payload)。 */
export function verifyJwtMiddleware(): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		const publicKey = c.env.CROSS_TOKEN_PUBLIC_KEY;
		if (!publicKey) {
			throw unauthorizedError('Cross-token signing key is not configured on this deployment.');
		}

		const header = c.req.header('Authorization');
		if (!header?.startsWith('Bearer ')) {
			throw unauthorizedError();
		}

		const token = header.slice('Bearer '.length).trim();
		if (!token) {
			throw unauthorizedError();
		}

		const payload = await verifyCrossToken(token, publicKey);
		c.set('crossToken', payload);
		await next();
	};
}

/**
 * 行业解析中间件：X-Industry-Id（可选）+ JWT scopes → 本次操作行业。
 * resolved 为 null 表示平台级查询（仅 GLOBAL）；ALLOWED_INDUSTRIES 配置时做部署级双重校验。
 */
export function resolveIndustryMiddleware(): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		const payload = c.get('crossToken');
		const requested = c.req.header('X-Industry-Id') ?? null;
		const resolved = resolveIndustryScope(payload.scopes, requested);
		assertDeploymentAllowsIndustry(resolved, parseAllowedIndustries(c.env.ALLOWED_INDUSTRIES));
		c.set('industryId', resolved);
		await next();
	};
}

/** 权限中间件：校验 JWT perms（social:view 等，随 WK 签发下发）。 */
export function requirePermission(permission: string): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		const payload = c.get('crossToken');
		if (!payload.perms.includes(permission)) {
			throw forbiddenError(`Permission required: ${permission}`);
		}
		await next();
	};
}

function parseAllowedIndustries(raw: string | undefined): string[] {
	if (!raw) {
		return [];
	}
	return raw
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean);
}
