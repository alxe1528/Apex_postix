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
