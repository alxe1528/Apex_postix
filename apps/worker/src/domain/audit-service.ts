import type { WorkerEnv } from '../env';

export type AuditInput = {
	industryId: string | null;
	userId: string | null;
	action: string;
	entityType: string;
	entityId: string;
	afterJson?: string | null;
	traceId: string;
};

/** 审计写入（fire-and-forget 语义由调用方决定是否 await；失败不阻塞业务）。 */
export function insertAuditStatement(env: WorkerEnv, input: AuditInput) {
	return env.DB.prepare(
		`INSERT INTO px_audit_logs (id, industry_id, user_id, action, entity_type, entity_id, before_json, after_json, ip_hash, user_agent, trace_id, created_at)
		VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)`,
	).bind(
		crypto.randomUUID(),
		input.industryId,
		input.userId,
		input.action,
		input.entityType,
		input.entityId,
		input.afterJson ?? null,
		input.traceId,
		new Date().toISOString(),
	);
}

export type AuditLogItem = {
	id: string;
	industryId: string | null;
	userId: string | null;
	action: string;
	entityType: string;
	entityId: string;
	afterJson: string | null;
	traceId: string | null;
	createdAt: string;
};

/** 审计查询（M5）：industryId 为 null 时查全行业（仅 GLOBAL 账号会到达此分支——中间件已解析）。 */
export async function listAuditLogs(
	env: WorkerEnv,
	industryId: string | null,
	query: { action: string | null; page: number; pageSize: number },
): Promise<{ items: AuditLogItem[]; total: number }> {
	const conditions: string[] = [];
	const bindings: (string | number)[] = [];
	if (industryId) {
		conditions.push('industry_id = ?');
		bindings.push(industryId);
	}
	if (query.action) {
		conditions.push('action = ?');
		bindings.push(query.action);
	}
	const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

	const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM px_audit_logs ${where}`)
		.bind(...bindings)
		.first<{ total: number }>();
	const rows = await env.DB.prepare(
		`SELECT id, industry_id, industry_id AS industryId, user_id, action, entity_type, entity_id, after_json, trace_id, created_at
		FROM px_audit_logs ${where}
		ORDER BY created_at DESC
		LIMIT ? OFFSET ?`,
	)
		.bind(...bindings, query.pageSize, (query.page - 1) * query.pageSize)
		.all<{
			id: string;
			industry_id: string | null;
			industryId: string | null;
			user_id: string | null;
			action: string;
			entity_type: string;
			entity_id: string;
			after_json: string | null;
			trace_id: string | null;
			created_at: string;
		}>();

	return {
		items: rows.results.map((row) => ({
			id: row.id,
			industryId: row.industry_id,
			userId: row.user_id,
			action: row.action,
			entityType: row.entity_type,
			entityId: row.entity_id,
			afterJson: row.after_json,
			traceId: row.trace_id,
			createdAt: row.created_at,
		})),
		total: totalRow?.total ?? 0,
	};
}

/** 审计可用的 action 枚举（前端筛选下拉用）。 */
export const AUDIT_ACTIONS = [
	'integration.bind',
	'integration.refresh',
	'integration.unbind',
	'post.create',
	'post.update',
	'post.cancel',
	'post.retry',
	'post.delete',
	'publish.success',
	'publish.fail',
	'publish.retry_scheduled',
	'media.upload',
	'media.delete',
] as const;
