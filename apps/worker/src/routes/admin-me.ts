import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { ok } from '../http';
import type { MeResponseData } from '@postix/shared';

/** GET /api/v1/me —— 当前令牌身份：用户/权限/数据范围/平台级标记/过期时间。 */
export const adminMeRoutes = new Hono<AppEnv>();

adminMeRoutes.get('/', (c) => {
	const payload = c.get('crossToken');
	const data: MeResponseData = {
		user: { id: payload.sub, name: payload.name },
		perms: payload.perms,
		scopes: payload.scopes,
		platformLevel: payload.scopes.some((scope) => scope.t === 'GLOBAL'),
		exp: payload.exp,
	};

	return c.json(ok(data, c.get('traceId')));
});
