import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { ok } from '../http';
import { validationError } from '../errors';
import { requirePermission } from '../middleware/auth';
import { SOCIAL_PERMISSIONS } from '@postix/shared';
import {
	batchDeleteMedia,
	cleanupMedia,
	deleteMedia,
	initMediaUpload,
	listMedia,
	mediaStats,
	readMediaObject,
	storeMediaUpload,
} from '../domain/media-service';

/**
 * 媒体库管理路由（docs/01-design.md §8/§9）。
 * 上传两步：POST /media/upload-init（登记）→ PUT /media/:id/upload（原始字节代理转存 R2）。
 * 公开读取 /media/:industryId/:mediaId/:filename 挂在 v1 之外（run_worker_first 含 /media/*）。
 */

export const adminMediaRoutes = new Hono<AppEnv>();

adminMediaRoutes.post('/upload-init', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const industryId = c.get('industryId');
	if (!industryId) {
		throw validationError('上传媒体需要先选择具体行业。');
	}

	const body = await c.req.json().catch(() => null);
	const filename = typeof (body as { filename?: unknown })?.filename === 'string' ? (body as { filename: string }).filename : '';
	const mimeType = typeof (body as { mimeType?: unknown })?.mimeType === 'string' ? (body as { mimeType: string }).mimeType : '';
	const sizeBytes = Number((body as { sizeBytes?: unknown })?.sizeBytes);
	if (!filename || !mimeType || !Number.isFinite(sizeBytes)) {
		throw validationError('请求参数无效（filename/mimeType/sizeBytes 必填）。');
	}

	const payload = c.get('crossToken');
	const result = await initMediaUpload(
		c.env,
		{ industryId, userId: payload.sub, traceId: c.get('traceId') },
		{ filename, mimeType, sizeBytes },
	);
	return c.json(ok(result, c.get('traceId')), 201);
});

adminMediaRoutes.put('/:id/upload', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const payload = c.get('crossToken');
	const body = await c.req.arrayBuffer();
	const contentType = c.req.header('content-type') ?? '';
	const result = await storeMediaUpload(
		c.env,
		{ industryId: c.get('industryId'), userId: payload.sub, traceId: c.get('traceId') },
		c.req.param('id'),
		body,
		contentType,
	);
	return c.json(ok(result, c.get('traceId')));
});

adminMediaRoutes.get('/', requirePermission(SOCIAL_PERMISSIONS.view), async (c) => {
	const usage = c.req.query('usage') === 'unused' ? 'unused' : 'all';
	const uploadedBefore = c.req.query('uploadedBefore') ?? null;
	const page = Math.max(1, Number(c.req.query('page') ?? '1') || 1);
	const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? '30') || 30));

	const data = await listMedia(c.env, c.get('industryId'), { usage, uploadedBefore, page, pageSize });
	return c.json(ok(data, c.get('traceId')));
});

adminMediaRoutes.get('/stats', requirePermission(SOCIAL_PERMISSIONS.view), async (c) => {
	const data = await mediaStats(c.env, c.get('industryId'));
	return c.json(ok(data, c.get('traceId')));
});

adminMediaRoutes.post('/batch-delete', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const body = await c.req.json().catch(() => null);
	const ids = (body as { ids?: unknown })?.ids;
	if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
		throw validationError('请求参数无效（ids 须为字符串数组）。');
	}

	const payload = c.get('crossToken');
	const data = await batchDeleteMedia(c.env, { industryId: c.get('industryId'), userId: payload.sub, traceId: c.get('traceId') }, ids);
	return c.json(ok(data, c.get('traceId')));
});

adminMediaRoutes.post('/cleanup', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const body = (await c.req.json().catch(() => ({}))) as { olderThanDays?: number; confirm?: boolean };
	const olderThanDays = Number(body.olderThanDays);
	const payload = c.get('crossToken');
	const data = await cleanupMedia(
		c.env,
		{ industryId: c.get('industryId'), userId: payload.sub, traceId: c.get('traceId') },
		{ olderThanDays: Number.isFinite(olderThanDays) && olderThanDays > 0 ? olderThanDays : undefined, confirm: body.confirm === true },
	);
	return c.json(ok(data, c.get('traceId')));
});

adminMediaRoutes.delete('/:id', requirePermission(SOCIAL_PERMISSIONS.integrationManage), async (c) => {
	const payload = c.get('crossToken');
	const result = await deleteMedia(
		c.env,
		{ industryId: c.get('industryId'), userId: payload.sub, traceId: c.get('traceId') },
		c.req.param('id'),
	);
	return c.json(ok(result, c.get('traceId')));
});

/** 媒体公开读取（本地 dev；生产走 R2 公开域直出）。发布语义要求 URL 公网可达，故无鉴权。 */
export const mediaReadRoutes = new Hono<{ Bindings: AppEnv['Bindings'] }>();

mediaReadRoutes.get('/:industryId/:mediaId/:filename', async (c) => {
	const result = await readMediaObject(c.env, c.req.param('industryId'), c.req.param('mediaId'), c.req.param('filename'));
	if (!result) {
		return c.body(null, 404);
	}
	return new Response(result.body, {
		headers: {
			'content-type': result.contentType,
			'cache-control': 'public, max-age=86400',
		},
	});
});
