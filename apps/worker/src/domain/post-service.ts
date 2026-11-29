import type { PostData, PostListItemData, PostStatus, PostTargetData, PostTargetInput } from '@postix/shared';
import { conflictError, notFoundError, validationError } from '../errors';
import type { WorkerEnv } from '../env';
import { getProvider } from '../providers/registry';
import { insertAuditStatement } from './audit-service';

/**
 * 帖子与发布队列（px_posts / px_post_targets）。
 * 行业隔离：写入操作必须显式 industryId；平台级（null）只允许列表/详情聚合查看。
 * 帖子聚合状态由 targets 汇总回写（见 aggregatePostStatus）。
 */

type TargetRow = {
	id: string;
	post_id: string;
	integration_id: string;
	platform: string;
	status: string;
	attempt_count: number;
	max_attempts: number;
	next_attempt_at: string | null;
	last_error_code: string | null;
	last_error_message: string | null;
	needs_review: number;
	published_at: string | null;
	published_url: string | null;
	content_override: string | null;
	options: string | null;
	media_ids: string | null;
};

type PostRow = {
	id: string;
	industry_id: string;
	content: string;
	publish_at: string | null;
	status: string;
	created_at: string;
	updated_at: string;
};

const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const TERMINAL_TARGET_STATUSES = new Set(['published', 'failed', 'cancelled']);

function toTargetData(row: TargetRow, integrationName: string | null): PostTargetData {
	return {
		id: row.id,
		platform: row.platform as PostTargetData['platform'],
		integrationId: row.integration_id,
		integrationName,
		status: row.status as TargetStatus,
		attemptCount: row.attempt_count,
		maxAttempts: row.max_attempts,
		nextAttemptAt: row.next_attempt_at,
		lastErrorCode: row.last_error_code,
		lastErrorMessage: row.last_error_message,
		needsReview: row.needs_review === 1,
		publishedAt: row.published_at,
		publishedUrl: row.published_url,
		contentOverride: row.content_override,
		subreddit: parseSubreddit(row.options),
		mediaIds: parseMediaIds(row.media_ids),
	};
}

function parseMediaIds(mediaIdsJson: string | null): string[] {
	if (!mediaIdsJson) {
		return [];
	}
	try {
		const ids = JSON.parse(mediaIdsJson) as unknown;
		return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

function parseSubreddit(optionsJson: string | null): string | null {
	if (!optionsJson) {
		return null;
	}
	try {
		const options = JSON.parse(optionsJson) as { subreddit?: string };
		return typeof options.subreddit === 'string' && options.subreddit ? options.subreddit : null;
	} catch {
		return null;
	}
}

type TargetStatus = PostTargetData['status'];

export type CreatePostContext = {
	industryId: string; // 写入必须显式行业
	userId: string;
	traceId: string;
};

/** 目标校验结果：integrationId → 行（含平台/媒体），供 INSERT 复用。 */
async function validateTargets(
	env: WorkerEnv,
	industryId: string,
	content: string,
	targets: PostTargetInput[],
): Promise<Map<string, { platform: string; contentOverride: string | null; options: string | null; mediaIds: string[] }>> {
	if (targets.length === 0) {
		throw validationError('至少选择一个发布目标（平台账号）。');
	}

	const integrationIds = targets.map((target) => target.integrationId);
	const placeholders = integrationIds.map(() => '?').join(', ');
	const integrationRows = await env.DB.prepare(
		`SELECT id, platform FROM px_integrations WHERE id IN (${placeholders}) AND industry_id = ? AND deleted_at IS NULL`,
	)
		.bind(...integrationIds, industryId)
		.all<{ id: string; platform: string }>();

	if (integrationRows.results.length !== new Set(integrationIds).size) {
		throw validationError('存在无效的发布目标（不属于当前行业或已解绑）。');
	}
	const platformById = new Map(integrationRows.results.map((row) => [row.id, row.platform]));

	// 媒体归属与数量校验（一次查询所有引用的媒体）
	const allMediaIds = [...new Set(targets.flatMap((target) => target.mediaIds ?? []))];
	const readyMediaIds = new Set<string>();
	if (allMediaIds.length > 0) {
		const mediaPlaceholders = allMediaIds.map(() => '?').join(', ');
		const mediaRows = await env.DB.prepare(
			`SELECT id FROM px_media WHERE id IN (${mediaPlaceholders}) AND industry_id = ? AND status = 'ready' AND deleted_at IS NULL`,
		)
			.bind(...allMediaIds, industryId)
			.all<{ id: string }>();
		for (const row of mediaRows.results) {
			readyMediaIds.add(row.id);
		}
	}

	const validated = new Map<string, { platform: string; contentOverride: string | null; options: string | null; mediaIds: string[] }>();
	for (const target of targets) {
		const platform = platformById.get(target.integrationId);
		if (!platform) {
			throw validationError('存在无效的发布目标。');
		}

		const provider = getProvider(platform);
		const contentOverride = target.contentOverride?.trim() ? target.contentOverride.trim() : null;
		// 每个目标按"override 优先"的有效文案校验该平台字数限制
		const effectiveContent = contentOverride ?? content;
		if (effectiveContent.length > provider.limits.maxChars) {
			throw validationError(
				`内容超出 ${provider.displayName} 限制（最长 ${provider.limits.maxChars} 字符，当前 ${effectiveContent.length}）。`,
			);
		}

		// 媒体：归属校验 + 平台数量上限
		const mediaIds = (target.mediaIds ?? []).filter((id) => id);
		if (mediaIds.length > provider.limits.maxMedia) {
			throw validationError(`${provider.displayName} 单帖最多 ${provider.limits.maxMedia} 个附件。`);
		}
		for (const mediaId of mediaIds) {
			if (!readyMediaIds.has(mediaId)) {
				throw validationError('附件媒体无效（不属于当前行业、未就绪或已删除）。');
			}
		}

		// Reddit 必须指定版块
		let options: string | null = null;
		if (platform === 'reddit') {
			const subreddit = target.options?.subreddit?.trim().replace(/^r\//i, '');
			if (!subreddit) {
				throw validationError('Reddit 发布目标必须指定版块（subreddit）。');
			}
			options = JSON.stringify({ subreddit });
		}

		validated.set(target.integrationId, { platform, contentOverride, options, mediaIds });
	}

	return validated;
}

/** 媒体引用重算：删该 post 全部 refs → 按 target.media_ids 插新（删旧插新原子化由调用方 batch 保证）。 */
function mediaRefStatements(
	env: WorkerEnv,
	postId: string,
	industryId: string,
	validatedTargets: Map<string, { mediaIds: string[] }>,
	targetIdsByIntegration: Map<string, string>,
): D1PreparedStatement[] {
	const statements: D1PreparedStatement[] = [env.DB.prepare(`DELETE FROM px_post_media_refs WHERE post_id = ?`).bind(postId)];
	const now = new Date().toISOString();
	for (const [integrationId, target] of validatedTargets.entries()) {
		const targetId = targetIdsByIntegration.get(integrationId);
		if (!targetId) continue;
		for (const mediaId of target.mediaIds) {
			statements.push(
				env.DB.prepare(
					`INSERT INTO px_post_media_refs (id, media_id, post_id, target_id, industry_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
				).bind(crypto.randomUUID(), mediaId, postId, targetId, industryId, now),
			);
		}
	}
	return statements;
}

export async function createPost(
	env: WorkerEnv,
	ctx: CreatePostContext,
	input: { content: string; publishAt: string | null; targets: PostTargetInput[] },
): Promise<string> {
	const content = input.content.trim();
	if (!content) {
		throw validationError('帖子内容不能为空。');
	}

	// publishAt：null = 草稿（不入队）；提供则必须为合法 UTC ISO（立即发布由前端传当前时间）
	if (input.publishAt !== null && !ISO_DATETIME_PATTERN.test(input.publishAt)) {
		throw validationError('发布时间必须为 UTC ISO 格式（YYYY-MM-DDTHH:mm:ss.sssZ）。');
	}

	const validatedTargets = await validateTargets(env, ctx.industryId, content, input.targets);

	const now = new Date().toISOString();
	const postId = crypto.randomUUID();
	const postStatus: PostStatus = input.publishAt ? 'scheduled' : 'draft';

	// target 行按 integration 生成（记录 targetId 供 media refs 关联）
	const targetIdsByIntegration = new Map<string, string>();
	const targetInserts: D1PreparedStatement[] = [];
	for (const [integrationId, target] of validatedTargets.entries()) {
		const targetId = crypto.randomUUID();
		targetIdsByIntegration.set(integrationId, targetId);
		targetInserts.push(
			env.DB.prepare(
				`INSERT INTO px_post_targets (
					id, post_id, integration_id, industry_id, platform, content_override, options, media_ids, status, max_attempts, next_attempt_at, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 5, ?, ?, ?)`,
			).bind(
				targetId,
				postId,
				integrationId,
				ctx.industryId,
				target.platform,
				target.contentOverride,
				target.options,
				JSON.stringify(target.mediaIds),
				input.publishAt,
				now,
				now,
			),
		);
	}

	const statements = [
		env.DB.prepare(
			`INSERT INTO px_posts (id, industry_id, created_by, content, publish_at, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		).bind(postId, ctx.industryId, ctx.userId, content, input.publishAt, postStatus, now, now),
		...targetInserts,
		...mediaRefStatements(env, postId, ctx.industryId, validatedTargets, targetIdsByIntegration),
		insertAuditStatement(env, {
			industryId: ctx.industryId,
			userId: ctx.userId,
			action: 'post.create',
			entityType: 'post',
			entityId: postId,
			afterJson: JSON.stringify({ publishAt: input.publishAt, targets: validatedTargets.size }),
			traceId: ctx.traceId,
		}),
	];

	await env.DB.batch(statements);
	return postId;
}

export async function listPosts(
	env: WorkerEnv,
	industryId: string | null,
	query: { status: string; page: number; pageSize: number },
): Promise<{ items: PostListItemData[]; total: number }> {
	const conditions = ['p.deleted_at IS NULL'];
	const bindings: (string | number)[] = [];
	if (industryId) {
		conditions.push('p.industry_id = ?');
		bindings.push(industryId);
	}
	if (query.status !== 'all') {
		conditions.push('p.status = ?');
		bindings.push(query.status);
	}
	const where = conditions.join(' AND ');

	const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM px_posts p WHERE ${where}`)
		.bind(...bindings)
		.first<{ total: number }>();
	const rows = await env.DB.prepare(
		`SELECT p.id, p.industry_id, p.content, p.publish_at, p.status, p.created_at,
			(SELECT COUNT(*) FROM px_post_targets t WHERE t.post_id = p.id) AS target_count,
			(SELECT COUNT(*) FROM px_post_targets t WHERE t.post_id = p.id AND t.status = 'published') AS published_count,
			(SELECT COUNT(*) FROM px_post_targets t WHERE t.post_id = p.id AND t.status = 'failed') AS failed_count
		FROM px_posts p WHERE ${where}
		ORDER BY COALESCE(p.publish_at, p.created_at) DESC
		LIMIT ? OFFSET ?`,
	)
		.bind(...bindings, query.pageSize, (query.page - 1) * query.pageSize)
		.all<{
			id: string;
			industry_id: string;
			content: string;
			publish_at: string | null;
			status: string;
			created_at: string;
			target_count: number;
			published_count: number;
			failed_count: number;
		}>();

	return {
		items: rows.results.map((row) => ({
			id: row.id,
			industryId: row.industry_id,
			content: row.content.length > 80 ? `${row.content.slice(0, 80)}…` : row.content,
			publishAt: row.publish_at,
			status: row.status as PostStatus,
			targetCount: row.target_count,
			publishedCount: row.published_count,
			failedCount: row.failed_count,
			createdAt: row.created_at,
		})),
		total: totalRow?.total ?? 0,
	};
}

export async function getPost(env: WorkerEnv, industryId: string | null, postId: string): Promise<PostData> {
	const post = await loadPostRow(env, industryId, postId);
	const targets = await loadPostTargets(env, postId);
	return {
		id: post.id,
		industryId: post.industry_id,
		content: post.content,
		publishAt: post.publish_at,
		status: post.status as PostStatus,
		createdAt: post.created_at,
		updatedAt: post.updated_at,
		targets,
	};
}

async function loadPostRow(env: WorkerEnv, industryId: string | null, postId: string): Promise<PostRow> {
	const conditions = ['id = ?', 'deleted_at IS NULL'];
	const bindings: string[] = [postId];
	if (industryId) {
		conditions.push('industry_id = ?');
		bindings.push(industryId);
	}

	const post = await env.DB.prepare(
		`SELECT id, industry_id, content, publish_at, status, created_at, updated_at FROM px_posts WHERE ${conditions.join(' AND ')}`,
	)
		.bind(...bindings)
		.first<PostRow>();
	if (!post) {
		throw notFoundError('Post not found.');
	}
	return post;
}

async function loadPostTargets(env: WorkerEnv, postId: string): Promise<PostTargetData[]> {
	const rows = await env.DB.prepare(
		`SELECT t.id, t.post_id, t.integration_id, t.platform, t.status, t.attempt_count, t.max_attempts,
			t.next_attempt_at, t.last_error_code, t.last_error_message, t.needs_review, t.published_at, t.published_url,
			t.content_override, t.options, t.media_ids,
			i.platform_account_name
		FROM px_post_targets t
		LEFT JOIN px_integrations i ON i.id = t.integration_id AND i.deleted_at IS NULL
		WHERE t.post_id = ?
		ORDER BY t.created_at`,
	)
		.bind(postId)
		.all<TargetRow & { platform_account_name: string | null }>();

	return rows.results.map((row) => toTargetData(row, row.platform_account_name));
}

/** 更新：仅 draft，或 scheduled 且全部 target 仍 pending（未进入发布流程）。 */
export async function updatePost(
	env: WorkerEnv,
	ctx: CreatePostContext & { postId: string },
	input: { content: string; publishAt: string | null; targets: PostTargetInput[] | null },
): Promise<void> {
	const post = await loadPostRow(env, ctx.industryId, ctx.postId);
	const targets = await loadPostTargets(env, ctx.postId);

	const editable = post.status === 'draft' || (post.status === 'scheduled' && targets.every((target) => target.status === 'pending'));
	if (!editable) {
		throw conflictError('该帖子已进入发布流程，不能编辑（可取消后重建）。');
	}

	const content = input.content.trim();
	if (!content) {
		throw validationError('帖子内容不能为空。');
	}
	if (input.publishAt !== null && !ISO_DATETIME_PATTERN.test(input.publishAt)) {
		throw validationError('发布时间必须为 UTC ISO 格式。');
	}

	// 目标变更（含 override/options）：仅全部 target 仍 pending 时允许（删旧插新）；先校验后写
	let validatedTargets: Awaited<ReturnType<typeof validateTargets>> | null = null;
	if (input.targets !== null) {
		if (!targets.every((target) => target.status === 'pending')) {
			throw conflictError('存在已发布/发布中的目标，不能变更发布目标。');
		}
		validatedTargets = await validateTargets(env, ctx.industryId, content, input.targets);
	}

	const now = new Date().toISOString();
	const statements: D1PreparedStatement[] = [
		env.DB.prepare(`UPDATE px_posts SET content = ?, publish_at = ?, status = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`).bind(
			content,
			input.publishAt,
			input.publishAt ? 'scheduled' : 'draft',
			now,
			ctx.postId,
		),
	];

	// 发布时间变化 → 同步队列时间
	if (input.publishAt) {
		statements.push(
			env.DB.prepare(`UPDATE px_post_targets SET next_attempt_at = ?, updated_at = ? WHERE post_id = ? AND status = 'pending'`).bind(
				input.publishAt,
				now,
				ctx.postId,
			),
		);
	}

	// 目标变更：删旧插新（override/options/media 一并重建 + media refs 重算）
	if (validatedTargets) {
		const targetIdsByIntegration = new Map<string, string>();
		statements.push(env.DB.prepare(`DELETE FROM px_post_targets WHERE post_id = ? AND status = 'pending'`).bind(ctx.postId));
		for (const [integrationId, target] of validatedTargets.entries()) {
			const targetId = crypto.randomUUID();
			targetIdsByIntegration.set(integrationId, targetId);
			statements.push(
				env.DB.prepare(
					`INSERT INTO px_post_targets (
						id, post_id, integration_id, industry_id, platform, content_override, options, media_ids, status, max_attempts, next_attempt_at, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 5, ?, ?, ?)`,
				).bind(
					targetId,
					ctx.postId,
					integrationId,
					ctx.industryId,
					target.platform,
					target.contentOverride,
					target.options,
					JSON.stringify(target.mediaIds),
					input.publishAt,
					now,
					now,
				),
			);
		}
		statements.push(...mediaRefStatements(env, ctx.postId, ctx.industryId, validatedTargets, targetIdsByIntegration));
	}

	statements.push(
		insertAuditStatement(env, {
			industryId: ctx.industryId,
			userId: ctx.userId,
			action: 'post.update',
			entityType: 'post',
			entityId: ctx.postId,
			afterJson: JSON.stringify({ publishAt: input.publishAt }),
			traceId: ctx.traceId,
		}),
	);

	await env.DB.batch(statements);
}

/** 取消：pending targets → cancelled；已有 published 的帖子聚合为 partial。 */
export async function cancelPost(env: WorkerEnv, ctx: CreatePostContext & { postId: string }): Promise<void> {
	const post = await loadPostRow(env, ctx.industryId, ctx.postId);
	if (['published', 'cancelled'].includes(post.status)) {
		throw conflictError('该帖子已完结，无需取消。');
	}

	const now = new Date().toISOString();
	await env.DB.batch([
		env.DB.prepare(
			`UPDATE px_post_targets SET status = 'cancelled', updated_at = ? WHERE post_id = ? AND status IN ('pending', 'publishing')`,
		).bind(now, ctx.postId),
		env.DB.prepare(`UPDATE px_posts SET status = 'cancelled', updated_at = ? WHERE id = ?`).bind(now, ctx.postId),
		insertAuditStatement(env, {
			industryId: ctx.industryId,
			userId: ctx.userId,
			action: 'post.cancel',
			entityType: 'post',
			entityId: ctx.postId,
			traceId: ctx.traceId,
		}),
	]);

	await aggregatePostStatus(env, ctx.postId);
}

/** 重发：failed / needs_review targets → pending（人工确认后执行，即 D5 策略）。 */
export async function retryPost(env: WorkerEnv, ctx: CreatePostContext & { postId: string; targetId?: string }): Promise<void> {
	const post = await loadPostRow(env, ctx.industryId, ctx.postId);
	if (post.status === 'draft') {
		throw conflictError('草稿无需重发（请先安排发布时间）。');
	}

	const now = new Date().toISOString();
	const conditions = [`post_id = ?`, `status = 'failed'`];
	const bindings: string[] = [ctx.postId];
	if (ctx.targetId) {
		conditions.push('id = ?');
		bindings.push(ctx.targetId);
	}

	const result = await env.DB.prepare(
		`UPDATE px_post_targets
		SET status = 'pending', attempt_count = 0, next_attempt_at = ?, needs_review = 0, last_error_code = NULL, last_error_message = NULL, claimed_at = NULL, claimed_by = NULL, updated_at = ?
		WHERE ${conditions.join(' AND ')}`,
	)
		.bind(now, now, ...bindings)
		.run();

	if ((result.meta.changes ?? 0) === 0) {
		throw conflictError('没有可重发的失败目标。');
	}

	await env.DB.batch([
		env.DB.prepare(`UPDATE px_posts SET status = 'scheduled', updated_at = ? WHERE id = ?`).bind(now, ctx.postId),
		insertAuditStatement(env, {
			industryId: ctx.industryId,
			userId: ctx.userId,
			action: 'post.retry',
			entityType: 'post',
			entityId: ctx.postId,
			afterJson: JSON.stringify({ targetId: ctx.targetId ?? null, retried: result.meta.changes }),
			traceId: ctx.traceId,
		}),
	]);
}

/** 删除：仅草稿或已完结帖子；软删帖子 + 未发布 targets 置 cancelled。 */
export async function deletePost(env: WorkerEnv, ctx: CreatePostContext & { postId: string }): Promise<void> {
	const post = await loadPostRow(env, ctx.industryId, ctx.postId);
	if (!['draft', 'published', 'partial', 'failed', 'cancelled'].includes(post.status)) {
		throw conflictError('发布中/待发布的帖子请先取消再删除。');
	}

	const now = new Date().toISOString();
	await env.DB.batch([
		env.DB.prepare(`UPDATE px_posts SET deleted_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, ctx.postId),
		env.DB.prepare(`DELETE FROM px_post_media_refs WHERE post_id = ?`).bind(ctx.postId),
		env.DB.prepare(`UPDATE px_post_targets SET status = 'cancelled', updated_at = ? WHERE post_id = ? AND status = 'pending'`).bind(
			now,
			ctx.postId,
		),
		insertAuditStatement(env, {
			industryId: ctx.industryId,
			userId: ctx.userId,
			action: 'post.delete',
			entityType: 'post',
			entityId: ctx.postId,
			traceId: ctx.traceId,
		}),
	]);
}

/** targets 全部终态后回写帖子聚合状态（cron 与管理操作共用）。 */
export async function aggregatePostStatus(env: WorkerEnv, postId: string): Promise<void> {
	const rows = await env.DB.prepare(`SELECT status, COUNT(*) AS count FROM px_post_targets WHERE post_id = ? GROUP BY status`)
		.bind(postId)
		.all<{ status: string; count: number }>();
	const counts = new Map(rows.results.map((row) => [row.status, row.count]));

	const nonTerminal = (counts.get('pending') ?? 0) + (counts.get('publishing') ?? 0);
	let status: PostStatus;
	if (nonTerminal > 0) {
		status = (counts.get('publishing') ?? 0) > 0 ? 'publishing' : 'scheduled';
	} else if ((counts.get('published') ?? 0) > 0 && (counts.get('failed') ?? 0) + (counts.get('cancelled') ?? 0) === 0) {
		status = 'published';
	} else if ((counts.get('failed') ?? 0) > 0 && (counts.get('published') ?? 0) === 0 && (counts.get('cancelled') ?? 0) === 0) {
		status = 'failed';
	} else if ((counts.get('cancelled') ?? 0) > 0 && (counts.get('published') ?? 0) === 0 && (counts.get('failed') ?? 0) === 0) {
		status = 'cancelled';
	} else {
		status = 'partial';
	}

	await env.DB.prepare(`UPDATE px_posts SET status = ?, updated_at = ? WHERE id = ?`).bind(status, new Date().toISOString(), postId).run();
}

export { TERMINAL_TARGET_STATUSES };
