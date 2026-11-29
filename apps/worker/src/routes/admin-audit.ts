import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { ok } from '../http';
import { requirePermission } from '../middleware/auth';
import { SOCIAL_PERMISSIONS } from '@postix/shared';
import { AUDIT_ACTIONS, listAuditLogs } from '../domain/audit-service';

/** 审计查询路由（M5）：行业隔离——非 GLOBAL 只看本行业；GLOBAL 平台级（无 X-Industry-Id）看全部。 */
export const adminAuditRoutes = new Hono<AppEnv>();

adminAuditRoutes.get('/', requirePermission(SOCIAL_PERMISSIONS.view), async (c) => {
	let action: string | null = c.req.query('action') ?? null;
	const page = Math.max(1, Number(c.req.query('page') ?? '1') || 1);
	const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? '20') || 20));

	if (action && !(AUDIT_ACTIONS as readonly string[]).includes(action)) {
		action = null;
	}

	const data = await listAuditLogs(c.env, c.get('industryId'), { action, page, pageSize });
	return c.json(ok({ ...data, actions: AUDIT_ACTIONS }, c.get('traceId')));
});
