import { Hono } from 'hono';
import type { AppEnv } from './context';
import { fail, ok } from './http';
import { ApiError } from './errors';
import { runPublisherTick } from './cron/publisher';
import { resolveIndustryMiddleware, requirePermission, traceIdMiddleware, verifyJwtMiddleware } from './middleware/auth';
import { writeRateLimitMiddleware } from './middleware/rate-limit';
import { adminMeRoutes } from './routes/admin-me';
import { adminPlatformRoutes } from './routes/admin-platforms';
import { adminIntegrationRoutes, integrationCallbackRoutes } from './routes/admin-integrations';
import { adminPostRoutes } from './routes/admin-posts';
import { adminMediaRoutes, mediaReadRoutes } from './routes/admin-media';
import { adminAuditRoutes } from './routes/admin-audit';
import { SOCIAL_PERMISSIONS } from '@postix/shared';

const app = new Hono<AppEnv>();

// 公开端点（无鉴权）
app.get('/api/health', (c) => c.json(ok({ env: c.env.APP_ENV, cronBatchSize: c.env.PX_CRON_BATCH_SIZE ?? '10' })));

// 媒体公开读取（本地 dev；生产走 R2 公开域直出。发布语义要求公网可达）
app.route('/media', mediaReadRoutes);

// /api/v1：跨服务 JWT 鉴权（docs/01-design.md §3/§4）
const v1 = new Hono<AppEnv>();
v1.use('*', traceIdMiddleware());

// OAuth 回调先于鉴权中间件注册：平台浏览器重定向无 Bearer，靠 state（KV 一次性）校验
v1.route('/integrations/callback', integrationCallbackRoutes);

v1.use('*', verifyJwtMiddleware());
v1.use('*', resolveIndustryMiddleware());
v1.use('*', requirePermission(SOCIAL_PERMISSIONS.view)); // v1 全部管理路由至少需要 social:view；业务路由再按需叠加更细权限
v1.use('*', writeRateLimitMiddleware()); // 写操作统一限流（30/min，KV 计数；GET 放行）

v1.route('/me', adminMeRoutes);
v1.route('/platforms', adminPlatformRoutes);
v1.route('/integrations', adminIntegrationRoutes);
v1.route('/posts', adminPostRoutes);
v1.route('/media', adminMediaRoutes);
v1.route('/audit', adminAuditRoutes);
app.route('/api/v1', v1);

// M5 挂载点：审计查询 / 限流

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
