import { Hono } from 'hono';
import type { WorkerEnv } from './env';
import { ok, fail } from './http';
import { ApiError } from './errors';
import { runPublisherTick } from './cron/publisher';

const app = new Hono<{ Bindings: WorkerEnv }>();

app.get('/api/health', (c) => c.json(ok({ env: c.env.APP_ENV, cronBatchSize: c.env.PX_CRON_BATCH_SIZE ?? '10' })));

// M1 挂载点：app.use('/api/v1/*', verifyJwt(...)) → routes/admin-*.ts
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
} satisfies ExportedHandler<WorkerEnv>;
