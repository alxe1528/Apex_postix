import { Hono } from 'hono';
import type { PlatformInfo } from '@postix/shared';
import type { AppEnv } from '../context';
import { ok } from '../http';
import { listProviders } from '../providers/registry';

/** GET /api/v1/platforms —— 平台清单与启用状态（未配凭证的平台前端隐藏绑定入口）。 */
export const adminPlatformRoutes = new Hono<AppEnv>();

adminPlatformRoutes.get('/', (c) => {
	const data: PlatformInfo[] = listProviders().map((provider) => ({
		platform: provider.platform,
		name: provider.displayName,
		enabled: provider.isConfigured(c.env),
		maxChars: provider.limits.maxChars,
		maxMedia: provider.limits.maxMedia,
	}));

	return c.json(ok(data, c.get('traceId')));
});
