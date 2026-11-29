import { Hono } from 'hono';
import { array, maxLength, minLength, nullable, object, optional, safeParse, string } from 'zod/mini';
import type { AppEnv } from '../context';
import { ok } from '../http';
import { validationError } from '../errors';
import { requirePermission } from '../middleware/auth';
import { postCreateRateLimitMiddleware } from '../middleware/rate-limit';
import { SOCIAL_PERMISSIONS } from '@postix/shared';
import { cancelPost, createPost, deletePost, getPost, listPosts, retryPost, updatePost } from '../domain/post-service';

/** 帖子管理路由（校验 + 分发；业务与 SQL 在 domain/post-service）。 */

const targetSchema = object({
	integrationId: string(),
	contentOverride: optional(nullable(string())),
	options: optional(
		object({
			subreddit: optional(string()),
		}),
	),
	mediaIds: optional(array(string())),
});
const createSchema = object({
	content: string(),
	publishAt: optional(nullable(string())),
	targets: array(targetSchema).check(minLength(1), maxLength(10)),
});
const updateSchema = object({
	content: string(),
	publishAt: optional(nullable(string())),
	targets: optional(nullable(array(targetSchema).check(minLength(1), maxLength(10)))),
});

export const adminPostRoutes = new Hono<AppEnv>();

adminPostRoutes.get('/', requirePermission(SOCIAL_PERMISSIONS.view), async (c) => {
	const page = Math.max(1, Number(c.req.query('page') ?? '1') || 1);
	const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? '20') || 20));
	const status = c.req.query('status') ?? 'all';

	const data = await listPosts(c.env, c.get('industryId'), { status, page, pageSize });
	return c.json(ok(data, c.get('traceId')));
});

adminPostRoutes.post('/', requirePermission(SOCIAL_PERMISSIONS.post), postCreateRateLimitMiddleware(), async (c) => {
	const body = await c.req.json().catch(() => null);
	const parsed = safeParse(createSchema, body);
	if (!parsed.success) {
		throw validationError('请求参数无效（content/targets 必填，targets 1~10 个）。');
	}

	const industryId = c.get('industryId');
	if (!industryId) {
		throw validationError('发帖需要先选择具体行业（平台级视图只读）。');
	}

	const payload = c.get('crossToken');
	const postId = await createPost(
		c.env,
		{ industryId, userId: payload.sub, traceId: c.get('traceId') },
		{
			content: parsed.data.content,
			publishAt: parsed.data.publishAt ?? null,
			targets: normalizeTargets(parsed.data.targets),
		},
	);

	return c.json(ok({ id: postId }, c.get('traceId')), 201);
});

/** zod 输出（contentOverride 可 null）→ 契约类型（undefined）归一；mediaIds 原样透传。 */
function normalizeTargets(
	targets: Array<{ integrationId: string; contentOverride?: string | null; options?: { subreddit?: string }; mediaIds?: string[] }>,
) {
	return targets.map((target) => ({
		integrationId: target.integrationId,
		contentOverride: target.contentOverride ?? undefined,
		options: target.options,
		mediaIds: target.mediaIds,
	}));
}

adminPostRoutes.get('/:id', requirePermission(SOCIAL_PERMISSIONS.view), async (c) => {
	const data = await getPost(c.env, c.get('industryId'), c.req.param('id'));
	return c.json(ok(data, c.get('traceId')));
});

adminPostRoutes.put('/:id', requirePermission(SOCIAL_PERMISSIONS.post), async (c) => {
	const body = await c.req.json().catch(() => null);
	const parsed = safeParse(updateSchema, body);
	if (!parsed.success) {
		throw validationError('请求参数无效。');
	}

	const industryId = c.get('industryId');
	if (!industryId) {
		throw validationError('编辑帖子需要先选择具体行业。');
	}

	const payload = c.get('crossToken');
	await updatePost(
		c.env,
		{ industryId, userId: payload.sub, traceId: c.get('traceId'), postId: c.req.param('id') },
		{
			content: parsed.data.content,
			publishAt: parsed.data.publishAt ?? null,
			targets: parsed.data.targets ? normalizeTargets(parsed.data.targets) : null,
		},
	);

	return c.json(ok({ updated: true }, c.get('traceId')));
});

adminPostRoutes.post('/:id/cancel', requirePermission(SOCIAL_PERMISSIONS.post), async (c) => {
	const industryId = c.get('industryId');
	if (!industryId) {
		throw validationError('取消帖子需要先选择具体行业。');
	}

	const payload = c.get('crossToken');
	await cancelPost(c.env, { industryId, userId: payload.sub, traceId: c.get('traceId'), postId: c.req.param('id') });
	return c.json(ok({ cancelled: true }, c.get('traceId')));
});

adminPostRoutes.post('/:id/retry', requirePermission(SOCIAL_PERMISSIONS.post), async (c) => {
	const industryId = c.get('industryId');
	if (!industryId) {
		throw validationError('重发需要先选择具体行业。');
	}

	const payload = c.get('crossToken');
	await retryPost(c.env, {
		industryId,
		userId: payload.sub,
		traceId: c.get('traceId'),
		postId: c.req.param('id'),
		targetId: c.req.query('targetId') ?? undefined,
	});
	return c.json(ok({ retried: true }, c.get('traceId')));
});

adminPostRoutes.delete('/:id', requirePermission(SOCIAL_PERMISSIONS.post), async (c) => {
	const industryId = c.get('industryId');
	if (!industryId) {
		throw validationError('删除帖子需要先选择具体行业。');
	}

	const payload = c.get('crossToken');
	await deletePost(c.env, { industryId, userId: payload.sub, traceId: c.get('traceId'), postId: c.req.param('id') });
	return c.json(ok({ deleted: true }, c.get('traceId')));
});
