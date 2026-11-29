import type {
	MediaBatchDeleteResult,
	MediaCleanupResult,
	MediaData,
	MediaListItemData,
	MediaListResult,
	MediaStatsData,
	MediaUploadInitResult,
} from '@postix/shared';
import { ApiError, conflictError, notFoundError, validationError } from '../errors';
import type { WorkerEnv } from '../env';
import { insertAuditStatement } from './audit-service';

/**
 * 媒体库与存储治理（docs/01-design.md §8）。
 * - 上传：两步——upload-init 登记 pending 行 → PUT 代理直存 R2（Workers R2 binding 无预签名，代理转存）
 * - 公网 URL：MEDIA_PUBLIC_URL（生产= R2 公开域）缺省回落 POSTIX_PUBLIC_URL（本地 dev 走 /media Worker 路由）
 * - 引用：px_post_media_refs 由帖子创建/编辑维护；删除按三级策略（active 引用阻断 / 草稿提示 / 其余放行）
 * - 删除即释放：R2 对象立即删除 + 行标 deleted（审计留量）+ refs 清理
 */

const MAX_FILE_BYTES = 50 * 1024 * 1024; // v1 单文件 50MB
const MAX_BATCH_DELETE = 50;

type MediaRow = {
	id: string;
	industry_id: string;
	filename: string;
	mime_type: string;
	size_bytes: number;
	status: string;
	created_at: string;
};

export function mediaPublicUrl(env: WorkerEnv, industryId: string, mediaId: string, filename: string): string {
	const base = (env.MEDIA_PUBLIC_URL ?? env.POSTIX_PUBLIC_URL).replace(/\/+$/, '');
	return `${base}/media/${encodeURIComponent(industryId)}/${encodeURIComponent(mediaId)}/${encodeURIComponent(filename)}`;
}

function toMediaData(env: WorkerEnv, row: MediaRow): MediaData {
	return {
		id: row.id,
		industryId: row.industry_id,
		filename: row.filename,
		mimeType: row.mime_type,
		sizeBytes: row.size_bytes,
		status: row.status as MediaData['status'],
		url: mediaPublicUrl(env, row.industry_id, row.id, row.filename),
		isImage: row.mime_type.startsWith('image/'),
		createdAt: row.created_at,
	};
}

/** 行业配额（var PX_MEDIA_QUOTA_MB，MB）；未配置返回 null。 */
function quotaBytes(env: WorkerEnv): number | null {
	const raw = Number(env.PX_MEDIA_QUOTA_MB ?? '');
	return Number.isFinite(raw) && raw > 0 ? Math.floor(raw * 1024 * 1024) : null;
}

/** 上传第一步：登记 pending 行（配额预检），返回 PUT 端点。 */
export async function initMediaUpload(
	env: WorkerEnv,
	ctx: { industryId: string; userId: string; traceId: string },
	input: { filename: string; mimeType: string; sizeBytes: number },
): Promise<MediaUploadInitResult> {
	const filename = input.filename.trim();
	if (!filename || filename.includes('/') || filename.includes('\\')) {
		throw validationError('文件名无效（不能包含路径分隔符）。');
	}
	if (!/^(image|video)\//.test(input.mimeType)) {
		throw validationError('仅支持 image/* 与 video/* 文件。');
	}
	if (input.sizeBytes <= 0 || input.sizeBytes > MAX_FILE_BYTES) {
		throw validationError(`文件大小须在 1B ~ ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)}MB 之间。`);
	}

	const quota = quotaBytes(env);
	if (quota !== null) {
		const stats = await mediaStats(env, ctx.industryId);
		if (stats.totalBytes + input.sizeBytes > quota) {
			throw conflictError(
				`超出行业媒体配额（已用 ${Math.floor(stats.totalBytes / 1024 / 1024)}MB / 配额 ${Math.floor(quota / 1024 / 1024)}MB），请先清理。`,
			);
		}
	}

	const mediaId = crypto.randomUUID();
	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO px_media (id, industry_id, uploaded_by, r2_key, filename, mime_type, size_bytes, status, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
	)
		.bind(mediaId, ctx.industryId, ctx.userId, `${ctx.industryId}/${mediaId}/${filename}`, filename, input.mimeType, input.sizeBytes, now)
		.run();

	return {
		mediaId,
		uploadUrl: `/api/v1/media/${mediaId}/upload`,
		maxSizeBytes: MAX_FILE_BYTES,
	};
}

/** 上传第二步：PUT 原始字节 → R2 → ready。失败保持 pending（cron 孤儿回收清理）。 */
export async function storeMediaUpload(
	env: WorkerEnv,
	ctx: { industryId: string | null; userId: string; traceId: string },
	mediaId: string,
	body: ArrayBuffer,
	contentType: string,
): Promise<MediaData> {
	const row = await loadMediaRow(env, mediaId);
	if (ctx.industryId && row.industry_id !== ctx.industryId) {
		throw notFoundError('Media not found.'); // 行业不匹配按不存在处理
	}
	if (row.status !== 'pending') {
		throw conflictError('该媒体已完成上传或不可上传。');
	}

	const mimeType = contentType.split(';')[0]?.trim() || row.mime_type;
	if (body.byteLength <= 0 || body.byteLength > MAX_FILE_BYTES) {
		throw validationError('上传内容为空或超出大小限制。');
	}

	await env.MEDIA.put(row.r2_key, body, { httpMetadata: { contentType: mimeType } });
	await env.DB.batch([
		env.DB.prepare(`UPDATE px_media SET status = 'ready', mime_type = ?, size_bytes = ?, updated_at = ? WHERE id = ?`).bind(
			mimeType,
			body.byteLength,
			new Date().toISOString(),
			mediaId,
		),
		insertAuditStatement(env, {
			industryId: row.industry_id,
			userId: ctx.userId,
			action: 'media.upload',
			entityType: 'media',
			entityId: mediaId,
			afterJson: JSON.stringify({ filename: row.filename, bytes: body.byteLength }),
			traceId: ctx.traceId,
		}),
	]);

	return toMediaData(env, { ...row, mime_type: mimeType, size_bytes: body.byteLength, status: 'ready' });
}

async function loadMediaRow(env: WorkerEnv, mediaId: string): Promise<MediaRow & { r2_key: string; uploaded_by: string }> {
	const row = await env.DB.prepare(
		`SELECT id, industry_id, uploaded_by, r2_key, filename, mime_type, size_bytes, status, created_at FROM px_media WHERE id = ?`,
	)
		.bind(mediaId)
		.first<MediaRow & { r2_key: string; uploaded_by: string }>();
	if (!row) {
		throw notFoundError('Media not found.');
	}
	return row;
}

type ReferenceRow = {
	post_id: string;
	post_status: string;
	post_content: string;
	target_status: string;
};

/** 引用检查：active 引用（scheduled/publishing 的 target）阻断；draft 引用提示；其余放行。 */
async function checkReferences(env: WorkerEnv, mediaId: string): Promise<{ blocked: ReferenceRow[]; draftOnly: ReferenceRow[] }> {
	const rows = await env.DB.prepare(
		`SELECT r.post_id, p.status AS post_status, p.content AS post_content, t.status AS target_status
		FROM px_post_media_refs r
		JOIN px_post_targets t ON t.id = r.target_id
		JOIN px_posts p ON p.id = r.post_id AND p.deleted_at IS NULL
		WHERE r.media_id = ?`,
	)
		.bind(mediaId)
		.all<ReferenceRow>();

	const blocked: ReferenceRow[] = [];
	const draftOnly: ReferenceRow[] = [];
	for (const row of rows.results) {
		const activeTarget = row.target_status === 'publishing' || (row.target_status === 'pending' && row.post_status === 'scheduled');
		if (activeTarget) {
			blocked.push(row);
		} else if (row.post_status === 'draft') {
			draftOnly.push(row);
		}
		// 终态引用（published/failed/cancelled）与已删帖：放行
	}
	return { blocked, draftOnly };
}

/** 列表：usage=unused 筛选"无 active 引用且无草稿引用"（即仅终态引用或无引用）。 */
export async function listMedia(
	env: WorkerEnv,
	industryId: string | null,
	query: { usage: 'all' | 'unused'; uploadedBefore: string | null; page: number; pageSize: number },
): Promise<MediaListResult> {
	const conditions = ["m.status = 'ready'"];
	const bindings: (string | number)[] = [];
	if (industryId) {
		conditions.push('m.industry_id = ?');
		bindings.push(industryId);
	}
	if (query.uploadedBefore) {
		conditions.push('m.created_at < ?');
		bindings.push(query.uploadedBefore);
	}
	const where = conditions.join(' AND ');

	const rows = await env.DB.prepare(
		`SELECT m.id, m.industry_id, m.filename, m.mime_type, m.size_bytes, m.status, m.created_at,
			(SELECT COUNT(*) FROM px_post_media_refs r
				JOIN px_post_targets t ON t.id = r.target_id
				JOIN px_posts p ON p.id = r.post_id AND p.deleted_at IS NULL
				WHERE r.media_id = m.id AND (t.status = 'publishing' OR (t.status = 'pending' AND p.status = 'scheduled'))) AS active_refs,
			(SELECT COUNT(*) FROM px_post_media_refs r
				JOIN px_posts p ON p.id = r.post_id AND p.deleted_at IS NULL
				WHERE r.media_id = m.id AND p.status = 'draft') AS draft_refs
		FROM px_media m WHERE ${where}
		ORDER BY m.created_at DESC
		LIMIT ? OFFSET ?`,
	)
		.bind(...bindings, query.pageSize, (query.page - 1) * query.pageSize)
		.all<MediaRow & { active_refs: number; draft_refs: number }>();

	const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM px_media m WHERE ${where}`)
		.bind(...bindings)
		.first<{ total: number }>();

	let items: MediaListItemData[] = rows.results.map((row) => ({
		...toMediaData(env, row),
		blockedByActivePost: row.active_refs > 0,
		referencedByDraftOnly: row.active_refs === 0 && row.draft_refs > 0,
	}));

	if (query.usage === 'unused') {
		items = items.filter((item) => !item.blockedByActivePost && !item.referencedByDraftOnly);
	}

	return { items, total: totalRow?.total ?? 0 };
}

export async function mediaStats(env: WorkerEnv, industryId: string | null): Promise<MediaStatsData> {
	const row = industryId
		? await env.DB.prepare(
				`SELECT COUNT(*) AS file_count, COALESCE(SUM(size_bytes), 0) AS total_bytes FROM px_media WHERE industry_id = ? AND status = 'ready'`,
			)
				.bind(industryId)
				.first<{ file_count: number; total_bytes: number }>()
		: await env.DB.prepare(
				`SELECT COUNT(*) AS file_count, COALESCE(SUM(size_bytes), 0) AS total_bytes FROM px_media WHERE status = 'ready'`,
			).first<{
				file_count: number;
				total_bytes: number;
			}>();

	return {
		fileCount: row?.file_count ?? 0,
		totalBytes: row?.total_bytes ?? 0,
		quotaBytes: quotaBytes(env),
	};
}

/** 单删（三级策略）：R2 对象立即删除 + 行标 deleted + refs 清理 + 审计。 */
export async function deleteMedia(
	env: WorkerEnv,
	ctx: { industryId: string | null; userId: string; traceId: string },
	mediaId: string,
): Promise<{ freedBytes: number }> {
	const row = await loadMediaRow(env, mediaId);
	if (ctx.industryId && row.industry_id !== ctx.industryId) {
		throw notFoundError('Media not found.');
	}
	if (row.status === 'deleted') {
		throw conflictError('该媒体已删除。');
	}

	const { blocked } = await checkReferences(env, mediaId);
	if (blocked.length > 0) {
		const detail = blocked
			.map((ref) => `帖子「${ref.post_content.slice(0, 20)}…」(${ref.target_status === 'publishing' ? '发布中' : '待发布'})`)
			.join('、');
		throw conflictError(`该媒体正被引用，不能删除：${detail}。请先取消或移除附件。`);
	}

	// R2 空间立即释放（找不到对象也继续——孤儿行清理场景）
	await env.MEDIA.delete(row.r2_key);
	const now = new Date().toISOString();
	await env.DB.batch([
		env.DB.prepare(`UPDATE px_media SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, mediaId),
		env.DB.prepare(`DELETE FROM px_post_media_refs WHERE media_id = ?`).bind(mediaId),
		insertAuditStatement(env, {
			industryId: row.industry_id,
			userId: ctx.userId,
			action: 'media.delete',
			entityType: 'media',
			entityId: mediaId,
			afterJson: JSON.stringify({ filename: row.filename, freedBytes: row.size_bytes }),
			traceId: ctx.traceId,
		}),
	]);

	return { freedBytes: row.size_bytes };
}

/** 批量删除（≤50）：逐项引用检查，返回成功/阻断明细。 */
export async function batchDeleteMedia(
	env: WorkerEnv,
	ctx: { industryId: string | null; userId: string; traceId: string },
	mediaIds: string[],
): Promise<MediaBatchDeleteResult> {
	if (mediaIds.length === 0 || mediaIds.length > MAX_BATCH_DELETE) {
		throw validationError(`批量删除一次 1~${MAX_BATCH_DELETE} 个文件。`);
	}

	const result: MediaBatchDeleteResult = { deleted: [], blocked: [] };
	for (const mediaId of mediaIds) {
		try {
			const { freedBytes } = await deleteMedia(env, ctx, mediaId);
			const row = await env.DB.prepare(`SELECT filename FROM px_media WHERE id = ?`).bind(mediaId).first<{ filename: string }>();
			result.deleted.push({ id: mediaId, filename: row?.filename ?? mediaId, freedBytes });
		} catch (error) {
			// 引用阻断/不存在等业务冲突跳过继续；其他异常（DB/R2 故障）向上抛
			if (error instanceof ApiError) {
				result.blocked.push({ id: mediaId, filename: mediaId, reason: error.message });
			} else {
				throw error;
			}
		}
	}
	return result;
}

/** 一键清理未引用：不带 confirm 返回预估；带 confirm 执行（同 batchDelete 逐项安全删除）。 */
export async function cleanupMedia(
	env: WorkerEnv,
	ctx: { industryId: string | null; userId: string; traceId: string },
	input: { olderThanDays?: number; confirm?: boolean },
): Promise<MediaCleanupResult> {
	const before =
		input.olderThanDays && input.olderThanDays > 0 ? new Date(Date.now() - input.olderThanDays * 86400_000).toISOString() : null;

	const conditions = ["m.status = 'ready'"];
	const bindings: (string | number)[] = [];
	if (ctx.industryId) {
		conditions.push('m.industry_id = ?');
		bindings.push(ctx.industryId);
	}
	if (before) {
		conditions.push('m.created_at < ?');
		bindings.push(before);
	}
	conditions.push(`NOT EXISTS (
		SELECT 1 FROM px_post_media_refs r
		JOIN px_post_targets t ON t.id = r.target_id
		JOIN px_posts p ON p.id = r.post_id AND p.deleted_at IS NULL
		WHERE r.media_id = m.id AND (t.status IN ('pending','publishing') OR p.status IN ('draft','scheduled'))
	)`);
	const where = conditions.join(' AND ');

	const estimateRow = await env.DB.prepare(
		`SELECT COUNT(*) AS count, COALESCE(SUM(m.size_bytes),0) AS bytes FROM px_media m WHERE ${where}`,
	)
		.bind(...bindings)
		.first<{ count: number; bytes: number }>();

	const estimate = { count: estimateRow?.count ?? 0, totalBytes: estimateRow?.bytes ?? 0 };
	if (!input.confirm) {
		return { estimate };
	}
	if (estimate.count === 0) {
		return { estimate, deleted: 0, freedBytes: 0 };
	}

	// 逐项安全删除（同单删语义；预估后到执行间隙可能新增引用，deleteMedia 会兜底阻断）
	const rows = await env.DB.prepare(`SELECT id FROM px_media m WHERE ${where} LIMIT ${MAX_BATCH_DELETE}`)
		.bind(...bindings)
		.all<{ id: string }>();
	const ids = rows.results.map((row) => row.id);
	const batch = await batchDeleteMedia(env, ctx, ids);

	return {
		estimate,
		deleted: batch.deleted.length,
		freedBytes: batch.deleted.reduce((sum, item) => sum + item.freedBytes, 0),
	};
}

/** cron 孤儿回收：pending 超 24h → error（上传中断的行；R2 对象由下次 cleanup 清）。 */
export async function reclaimOrphanUploads(env: WorkerEnv, now: Date): Promise<void> {
	const staleBefore = new Date(now.getTime() - 24 * 3600_000).toISOString();
	await env.DB.prepare(`UPDATE px_media SET status = 'error', updated_at = ? WHERE status = 'pending' AND created_at < ?`)
		.bind(now.toISOString(), staleBefore)
		.run();
}

/** 读取媒体对象（/media 路由）：ready 状态才可读（发布语义需要公网可达）。 */
export async function readMediaObject(
	env: WorkerEnv,
	industryId: string,
	mediaId: string,
	filename: string,
): Promise<{ body: ReadableStream | ArrayBuffer; contentType: string } | null> {
	const row = await env.DB.prepare(`SELECT r2_key, mime_type, status FROM px_media WHERE id = ? AND industry_id = ? AND filename = ?`)
		.bind(mediaId, industryId, filename)
		.first<{ r2_key: string; mime_type: string; status: string }>();
	if (!row || row.status !== 'ready') {
		return null;
	}

	const object = await env.MEDIA.get(row.r2_key);
	if (!object) {
		return null;
	}

	return { body: object.body, contentType: row.mime_type };
}
