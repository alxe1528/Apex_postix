import type { AuditListResultData } from '@postix/shared';
import { apiFetch } from './client';

export function fetchAuditLogs(query: { action?: string; page?: number; pageSize?: number } = {}): Promise<AuditListResultData> {
	const params = new URLSearchParams({ page: String(query.page ?? 1), pageSize: String(query.pageSize ?? 20) });
	if (query.action) {
		params.set('action', query.action);
	}
	return apiFetch<AuditListResultData>(`/api/v1/audit?${params.toString()}`);
}
