import type { WorkerEnv } from '../env';
import { aggregatePostStatus } from '../domain/post-service';
import { loadIntegrationForPublish, saveRefreshedTokens } from '../domain/integration-service';
import { insertAuditStatement } from '../domain/audit-service';
import { mediaPublicUrl, reclaimOrphanUploads } from '../domain/media-service';
import { classifyProviderError } from '../providers/http';
import { getProvider } from '../providers/registry';
import { ProviderError } from '../providers/types';

/**
 * 发布调度器：每分钟 cron tick（见 docs/01-design.md §6）。
 *  1. 回收卡死（publishing 超 5 分钟 → pending）
 *  2. 公平取件（按行业分组轮转，总上限 PX_CRON_BATCH_SIZE）
 *  3. 原子抢占（UPDATE ... WHERE status='pending'，changes===1 才发布，防 cron 重叠双发）
 *  4. 发布：token 临期先刷新（AUTH 失败自动刷新重试一次）；错误分类走退避/转人工
 *  5. targets 全部终态后回写帖子聚合状态 + 审计
 */

const BACKOFF_SECONDS = [60, 300, 1800, 7200]; // 尝试 1~4 次后的退避间隔；第 5 次失败即 failed
const STALE_CLAIM_MS = 5 * 60 * 1000;
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

type DueTargetRow = {
	id: string;
	post_id: string;
	integration_id: string;
	industry_id: string;
	platform: string;
	content_override: string | null;
	options: string | null;
	media_ids: string | null;
};

export async function runPublisherTick(env: WorkerEnv): Promise<void> {
	const now = new Date();
	const tickId = crypto.randomUUID();
	const batchSize = Math.max(1, Number(env.PX_CRON_BATCH_SIZE ?? '10') || 10);

	try {
		await reclaimStaleClaims(env, now);
		await reclaimOrphanUploadsIfDue(env, now);
		const dueTargets = await fetchDueTargets(env, now, batchSize);
		for (const target of dueTargets) {
			await processTarget(env, target, tickId, new Date());
		}
	} catch (error) {
		// cron 无请求上下文：错误只进日志（observability），不能让单个 target 炸掉整个 tick 外的循环
		console.error(`[postix] publisher tick error (tickId=${tickId}):`, error);
	}
}

/** 孤儿媒体回收（docs §8.6）：整点 tick 才做，避免每分钟扫表。 */
async function reclaimOrphanUploadsIfDue(env: WorkerEnv, now: Date): Promise<void> {
	if (now.getUTCMinutes() !== 0) {
		return;
	}
	await reclaimOrphanUploads(env, now);
}

async function reclaimStaleClaims(env: WorkerEnv, now: Date): Promise<void> {
	const staleBefore = new Date(now.getTime() - STALE_CLAIM_MS).toISOString();
	await env.DB.prepare(
		`UPDATE px_post_targets
		SET status = 'pending', last_error_code = 'STALE_CLAIM', last_error_message = '发布中断（Worker 崩溃或超时），已回收重排。', claimed_at = NULL, claimed_by = NULL, updated_at = ?
		WHERE status = 'publishing' AND claimed_at IS NOT NULL AND claimed_at < ?`,
	)
		.bind(now.toISOString(), staleBefore)
		.run();
}

async function fetchDueTargets(env: WorkerEnv, now: Date, batchSize: number): Promise<DueTargetRow[]> {
	const result = await env.DB.prepare(
		`SELECT id, post_id, integration_id, industry_id, platform, content_override, options, media_ids
		FROM px_post_targets
		WHERE status = 'pending' AND needs_review = 0 AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?
		ORDER BY next_attempt_at ASC
		LIMIT ?`,
	)
		.bind(now.toISOString(), batchSize * 3)
		.all<DueTargetRow>();

	// 行业公平：按 industry 分组轮转取件，防止单个行业积压饿死其他行业
	const byIndustry = new Map<string, DueTargetRow[]>();
	for (const row of result.results) {
		const group = byIndustry.get(row.industry_id) ?? [];
		group.push(row);
		byIndustry.set(row.industry_id, group);
	}

	const picked: DueTargetRow[] = [];
	let round = 0;
	while (picked.length < batchSize) {
		let pickedThisRound = 0;
		for (const group of byIndustry.values()) {
			if (round < group.length && picked.length < batchSize) {
				picked.push(group[round]!);
				pickedThisRound++;
			}
		}
		if (pickedThisRound === 0) {
			break;
		}
		round++;
	}
	return picked;
}

async function processTarget(env: WorkerEnv, target: DueTargetRow, tickId: string, now: Date): Promise<void> {
	// 原子抢占：并发 tick / 与管理操作竞争时只有一个赢家
	const claim = await env.DB.prepare(
		`UPDATE px_post_targets SET status = 'publishing', claimed_at = ?, claimed_by = ?, updated_at = ? WHERE id = ? AND status = 'pending' AND needs_review = 0`,
	)
		.bind(now.toISOString(), tickId, now.toISOString(), target.id)
		.run();
	if ((claim.meta.changes ?? 0) !== 1) {
		return;
	}

	// 帖子可能已被取消/删除
	const post = await env.DB.prepare(`SELECT content, status, deleted_at FROM px_posts WHERE id = ?`)
		.bind(target.post_id)
		.first<{ content: string; status: string; deleted_at: string | null }>();
	if (!post || post.deleted_at || post.status === 'cancelled') {
		await finishTarget(env, target, { code: 'CANCELLED', message: '帖子已取消或删除。' }, now, tickId);
		await aggregatePostStatus(env, target.post_id);
		return;
	}

	// 该目标的有效文案：平台 override 优先（M3）；Reddit 版块参数；媒体公网 URL（M4）
	const effectiveContent = target.content_override ?? post.content;
	const subreddit = parseSubreddit(target.options);
	const mediaUrls = await resolveMediaUrls(env, target.media_ids);

	const integration = await loadIntegrationForPublish(env, target.integration_id);
	if (!integration || !integration.tokens.accessToken) {
		await finishTarget(env, target, { code: 'AUTH', message: '平台账号绑定不存在或令牌不可解，请重新绑定。' }, now, tickId);
		await markIntegrationError(env, target.integration_id, '令牌不可解（密钥变更或数据损坏）');
		await aggregatePostStatus(env, target.post_id);
		return;
	}

	const provider = getProvider(target.platform);
	const credentials = provider.credentials(env);
	let accessToken: string;

	// 临期 token 先刷新（含 AUTH 失败后的强制刷新重试）
	try {
		accessToken = await ensureFreshToken(env, integration.tokens, credentials, target.platform, target.integration_id);
	} catch (error) {
		const kind = classifyProviderError(error);
		await finishTarget(env, target, { code: kind, message: `令牌刷新失败：${errorMessage(error)}` }, now, tickId);
		await markIntegrationError(env, target.integration_id, errorMessage(error));
		await aggregatePostStatus(env, target.post_id);
		return;
	}

	// 发布
	let publishError: unknown;
	try {
		const result = await provider.publish({ accessToken, content: effectiveContent, subreddit, mediaUrls }, credentials);
		const finished = new Date().toISOString();
		await env.DB.batch([
			env.DB.prepare(
				`UPDATE px_post_targets SET status = 'published', attempt_count = attempt_count + 1, published_at = ?, published_url = ?, updated_at = ? WHERE id = ?`,
			).bind(finished, result.url ?? null, finished, target.id),
			insertAuditStatement(env, {
				industryId: target.industry_id,
				userId: null,
				action: 'publish.success',
				entityType: 'post_target',
				entityId: target.id,
				afterJson: JSON.stringify({ platform: target.platform, platformPostId: result.platformPostId }),
				traceId: tickId,
			}),
		]);
		await aggregatePostStatus(env, target.post_id);
		return;
	} catch (error) {
		publishError = error;
	}

	// 失败分类：AUTH → 强制刷新令牌后原地重试一次；其余按状态机处理
	const kind = classifyProviderError(publishError);
	if (kind === 'AUTH' && integration.tokens.refreshToken) {
		try {
			const tokenSet = await provider.refreshAccessToken(integration.tokens.refreshToken, credentials);
			await saveRefreshedTokens(env, {
				integrationId: target.integration_id,
				accessToken: tokenSet.accessToken,
				refreshToken: tokenSet.refreshToken,
				expiresAt: tokenSet.expiresAt,
			});
			const retry = await provider.publish(
				{ accessToken: tokenSet.accessToken, content: effectiveContent, subreddit, mediaUrls },
				credentials,
			);
			const finished = new Date().toISOString();
			await env.DB.batch([
				env.DB.prepare(
					`UPDATE px_post_targets SET status = 'published', attempt_count = attempt_count + 2, published_at = ?, published_url = ?, updated_at = ? WHERE id = ?`,
				).bind(finished, retry.url ?? null, finished, target.id),
				insertAuditStatement(env, {
					industryId: target.industry_id,
					userId: null,
					action: 'publish.success',
					entityType: 'post_target',
					entityId: target.id,
					afterJson: JSON.stringify({ platform: target.platform, platformPostId: retry.platformPostId, afterTokenRefresh: true }),
					traceId: tickId,
				}),
			]);
			await aggregatePostStatus(env, target.post_id);
			return;
		} catch (retryError) {
			publishError = retryError;
		}
	}

	await handleFailure(env, target, publishError, now, tickId);
	await aggregatePostStatus(env, target.post_id);
}

async function handleFailure(env: WorkerEnv, target: DueTargetRow, error: unknown, now: Date, tickId: string): Promise<void> {
	const kind = classifyProviderError(error);
	const message = errorMessage(error);
	const current = await env.DB.prepare(`SELECT attempt_count, max_attempts FROM px_post_targets WHERE id = ?`)
		.bind(target.id)
		.first<{ attempt_count: number; max_attempts: number }>();
	const attempts = (current?.attempt_count ?? 0) + 1;
	const maxAttempts = current?.max_attempts ?? 5;

	if (kind === 'TIMEOUT') {
		// D5 策略：超时可能实际已发出（平台无幂等键），不自动重试，转人工确认
		await finishTarget(env, target, { code: 'TIMEOUT', message: `平台响应超时，可能已发布，请人工核对后再重发。${message}` }, now, tickId, {
			needsReview: true,
			attempts,
		});
		return;
	}

	if (kind === 'PERMANENT' || attempts >= maxAttempts) {
		await finishTarget(env, target, { code: kind, message }, now, tickId, { attempts });
		return;
	}

	// RETRYABLE / AUTH（无 refresh token 的 AUTH 也走退避）：按退避表重排
	const backoffSeconds = BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)] ?? 7200;
	const nextAttemptAt = new Date(now.getTime() + backoffSeconds * 1000).toISOString();
	await env.DB.batch([
		env.DB.prepare(
			`UPDATE px_post_targets
			SET status = 'pending', attempt_count = ?, next_attempt_at = ?, last_error_code = ?, last_error_message = ?, claimed_at = NULL, claimed_by = NULL, updated_at = ?
			WHERE id = ?`,
		).bind(attempts, nextAttemptAt, kind, message, now.toISOString(), target.id),
		insertAuditStatement(env, {
			industryId: target.industry_id,
			userId: null,
			action: 'publish.retry_scheduled',
			entityType: 'post_target',
			entityId: target.id,
			afterJson: JSON.stringify({ kind, attempts, nextAttemptAt }),
			traceId: tickId,
		}),
	]);
}

/** target 转终态 failed：更新行 + 写审计（publish.fail）。 */
async function finishTarget(
	env: WorkerEnv,
	target: DueTargetRow,
	error: { code: string; message: string },
	now: Date,
	tickId: string,
	options?: { needsReview?: boolean; attempts?: number },
): Promise<void> {
	await env.DB.batch([
		env.DB.prepare(
			`UPDATE px_post_targets
			SET status = 'failed', attempt_count = COALESCE(?, attempt_count + 1), last_error_code = ?, last_error_message = ?, needs_review = ?, claimed_at = NULL, claimed_by = NULL, updated_at = ?
			WHERE id = ?`,
		).bind(options?.attempts ?? null, error.code, error.message, options?.needsReview ? 1 : 0, now.toISOString(), target.id),
		insertAuditStatement(env, {
			industryId: target.industry_id,
			userId: null,
			action: 'publish.fail',
			entityType: 'post_target',
			entityId: target.id,
			afterJson: JSON.stringify({ code: error.code, message: error.message, needsReview: options?.needsReview ?? false }),
			traceId: tickId,
		}),
	]);
}

async function ensureFreshToken(
	env: WorkerEnv,
	tokens: { accessToken: string | null; refreshToken: string | null; expiresAt: string | null },
	credentials: ReturnType<ReturnType<typeof getProvider>['credentials']>,
	platform: string,
	integrationId: string,
): Promise<string> {
	const expiresAt = tokens.expiresAt ? new Date(tokens.expiresAt).getTime() : Number.NaN;
	const needsRefresh = Number.isNaN(expiresAt) || expiresAt - Date.now() < TOKEN_REFRESH_MARGIN_MS;
	if (!needsRefresh) {
		return tokens.accessToken ?? '';
	}
	if (!tokens.refreshToken) {
		return tokens.accessToken ?? ''; // 无刷新令牌：直接尝试现有 token（失败走 AUTH 分支）
	}

	const provider = getProvider(platform);
	const tokenSet = await provider.refreshAccessToken(tokens.refreshToken, credentials);
	await saveRefreshedTokens(env, {
		integrationId,
		accessToken: tokenSet.accessToken,
		refreshToken: tokenSet.refreshToken,
		expiresAt: tokenSet.expiresAt,
	});
	return tokenSet.accessToken;
}

async function markIntegrationError(env: WorkerEnv, integrationId: string, message: string): Promise<void> {
	await env.DB.prepare(`UPDATE px_integrations SET status = 'expired', error_message = ?, updated_at = ? WHERE id = ?`)
		.bind(message, new Date().toISOString(), integrationId)
		.run();
}

function errorMessage(error: unknown): string {
	if (error instanceof ProviderError) {
		return error.message;
	}
	return error instanceof Error ? error.message : String(error);
}

function parseSubreddit(optionsJson: string | null): string | undefined {
	if (!optionsJson) {
		return undefined;
	}
	try {
		const options = JSON.parse(optionsJson) as { subreddit?: string };
		return typeof options.subreddit === 'string' && options.subreddit ? options.subreddit : undefined;
	} catch {
		return undefined;
	}
}

/** media_ids → 公网 URL 列表（R2 公开域 / dev 走 /media 路由）。 */
async function resolveMediaUrls(env: WorkerEnv, mediaIdsJson: string | null): Promise<string[]> {
	if (!mediaIdsJson) {
		return [];
	}
	let ids: string[];
	try {
		const parsed = JSON.parse(mediaIdsJson) as unknown;
		if (!Array.isArray(parsed)) {
			return [];
		}
		ids = parsed.filter((id): id is string => typeof id === 'string');
	} catch {
		return [];
	}
	if (ids.length === 0) {
		return [];
	}

	const placeholders = ids.map(() => '?').join(', ');
	const rows = await env.DB.prepare(
		`SELECT id, industry_id, filename FROM px_media WHERE id IN (${placeholders}) AND status = 'ready' AND deleted_at IS NULL`,
	)
		.bind(...ids)
		.all<{ id: string; industry_id: string; filename: string }>();

	return rows.results.map((row) => mediaPublicUrl(env, row.industry_id, row.id, row.filename));
}
