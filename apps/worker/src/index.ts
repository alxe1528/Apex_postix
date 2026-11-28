import { Hono } from 'hono';
import type { AppEnv } from './context';
import { fail, ok } from './http';
import { ApiError } from './errors';
import { runPublisherTick } from './cron/publisher';
import { resolveIndustryMiddleware, requirePermission, traceIdMiddleware, verifyJwtMiddleware } from './middleware/auth';
import { adminMeRoutes } from './routes/admin-me';
import { SOCIAL_PERMISSIONS } from '@postix/shared';

const app = new Hono<AppEnv>();

// 公开端点（无鉴权）
app.get('/api/health', (c) => c.json(ok({ env: c.env.APP_ENV, cronBatchSize: c.env.PX_CRON_BATCH_SIZE ?? '10' })));

// /api/v1：跨服务 JWT 鉴权 + 行业解析（docs/01-design.md §3/§4）
const v1 = new Hono<AppEnv>();
v1.use('*', traceIdMiddleware());
v1.use('*', verifyJwtMiddleware());
v1.use('*', resolveIndustryMiddleware());
v1.use('*', requirePermission(SOCIAL_PERMISSIONS.view)); // v1 全部路由至少需要 social:view；业务路由再按需叠加更细权限
v1.route('/me', adminMeRoutes);
app.route('/api/v1', v1);

// M2 挂载点：/api/v1/integrations、/api/v1/posts（routes/admin-*.ts，业务在 domain/）
// M2 挂载点：/media/:industryId/:mediaId/:filename（本地开发媒体读取，生产走 R2 公开域）

app.onError((error, c) => {
	if (error instanceof ApiError) {
		return c.json(fail(error.code, error.message), error.status);
	}

	console.error('postix unhandled error:', error);
	return c.json(fail('INTERNAL_ERROR', 'Internal error.'), 500);
});

export default {
	fetch: app.fetch,
	async scheduled(_event, env, ctx) {
		ctx.waitUntil(runPublisherTick(env));
	},
} satisfies ExportedHandler<AppEnv['Bindings']>;
