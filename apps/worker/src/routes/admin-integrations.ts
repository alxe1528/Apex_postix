import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { ok } from '../http';
import { forbiddenError, validationError } from '../errors';
import { requirePermission } from '../middleware/auth';
import { SOCIAL_PERMISSIONS } from '@postix/shared';
import {
	createAuthorization,
	deleteIntegration,
	handleOAuthCallback,
	listIntegrations,
	refreshIntegration,
} from '../domain/integration-service';
import { isKnownPlatform } from '../providers/registry';

/**
 * 平台账号绑定路由。
 * - /integrations：管理端（跨服务 JWT 鉴权）
 * - /integrations/callback/:platform：平台 OAuth 回调（浏览器重定向进入，无 Bearer——state 一次性校验）
 */

export const adminIntegrationRoutes = new Hono<AppEnv>();

adminIntegrationRoutes.get('/', requirePermission(SOCIAL_PERMISSIONS.view), async (c) => {
	const data = await listIntegrations(c.env, c.get('industryId'));
	return c.json(ok(data, c.get('traceId')));
});

adminIntegrationRoutes.post('/:platform/authorize', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const platform = c.req.param('platform');
	if (!isKnownPlatform(platform)) {
		throw validationError(`不支持的平台：${platform}`);
	}

	const industryId = c.get('industryId');
	if (!industryId) {
		// 绑定必须落到具体行业：平台级（GLOBAL 未选行业）不允许
		throw forbiddenError('绑定平台账号需要先选择具体行业（平台级视图只读）。');
	}

	const payload = c.get('crossToken');
	const authorizeUrl = await createAuthorization(c.env, {
		platform,
		industryId,
		userId: payload.sub,
		traceId: c.get('traceId'),
	});

	return c.json(ok({ authorizeUrl }, c.get('traceId')));
});

adminIntegrationRoutes.post('/:id/refresh', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const payload = c.get('crossToken');
	const data = await refreshIntegration(c.env, {
		integrationId: c.req.param('id'),
		industryId: c.get('industryId'),
		userId: payload.sub,
		traceId: c.get('traceId'),
	});
	return c.json(ok(data, c.get('traceId')));
});

adminIntegrationRoutes.delete('/:id', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const payload = c.get('crossToken');
	await deleteIntegration(c.env, {
		integrationId: c.req.param('id'),
		industryId: c.get('industryId'),
		userId: payload.sub,
		traceId: c.get('traceId'),
	});
	return c.json(ok({ deleted: true }, c.get('traceId')));
});

/**
 * OAuth 回调（无鉴权中间件——注册顺序保证其先于 verifyJwt 返回）。
 * 平台重定向：?code=...&state=...；成功后 302 回 SPA。
 */
export const integrationCallbackRoutes = new Hono<AppEnv>();

integrationCallbackRoutes.get('/:platform', async (c) => {
	const platform = c.req.param('platform');
	const code = c.req.query('code');
	const state = c.req.query('state');
	const spaBase = c.env.POSTIX_PUBLIC_URL.replace(/\/+$/, '');

	if (!code || !state || !isKnownPlatform(platform)) {
		return c.redirect(`${spaBase}/?integration=failed&message=${encodeURIComponent('回调参数缺失或无效')}`);
	}

	try {
		const result = await handleOAuthCallback(c.env, { platform, code, state });
		return c.redirect(
			`${spaBase}/?integration=bound&platform=${encodeURIComponent(result.platform)}&account=${encodeURIComponent(result.accountName)}`,
		);
	} catch (error) {
		const message = error instanceof Error ? error.message : '绑定失败';
		return c.redirect(`${spaBase}/?integration=failed&message=${encodeURIComponent(message.slice(0, 200))}`);
	}
});
