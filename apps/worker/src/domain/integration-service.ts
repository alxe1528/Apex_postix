import type { IntegrationData, PlatformId } from '@postix/shared';
import { conflictError, notFoundError, validationError } from '../errors';
import type { WorkerEnv } from '../env';
import { decryptSecret, encryptSecret } from '../crypto/encryption';
import { deriveCodeChallenge, generateCodeVerifier, generateState } from '../crypto/pkce';
import { getProvider } from '../providers/registry';
import { insertAuditStatement } from './audit-service';

/**
 * 平台账号绑定（px_integrations）：OAuth 授权发起 / 回调换绑 / 刷新 / 解绑。
 * token 落库一律 AES-GCM 密文；密文与明文都不下发前端、不进日志。
 */

const OAUTH_STATE_TTL_SECONDS = 600;
const STATE_KEY_PREFIX = 'oauth:state:';

type IntegrationRow = {
	id: string;
	industry_id: string;
	platform: string;
	platform_account_id: string;
	platform_account_name: string | null;
	platform_account_avatar: string | null;
	token_expires_at: string | null;
	status: string;
	error_message: string | null;
	created_at: string;
};

function toIntegrationData(row: IntegrationRow): IntegrationData {
	return {
		id: row.id,
		industryId: row.industry_id,
		platform: row.platform as PlatformId,
		platformAccountId: row.platform_account_id,
		platformAccountName: row.platform_account_name,
		platformAccountAvatar: row.platform_account_avatar,
		status: row.status as IntegrationData['status'],
		errorMessage: row.error_message,
		tokenExpiresAt: row.token_expires_at,
		createdAt: row.created_at,
	};
}

/** 列表：industryId 为 null 时为平台级跨行业聚合（GLOBAL）。 */
export async function listIntegrations(env: WorkerEnv, industryId: string | null): Promise<IntegrationData[]> {
	const query = industryId
		? `SELECT id, industry_id, platform, platform_account_id, platform_account_name, platform_account_avatar, token_expires_at, status, error_message, created_at
			FROM px_integrations WHERE industry_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`
		: `SELECT id, industry_id, platform, platform_account_id, platform_account_name, platform_account_avatar, token_expires_at, status, error_message, created_at
			FROM px_integrations WHERE deleted_at IS NULL ORDER BY industry_id, created_at DESC`;

	const statement = industryId ? env.DB.prepare(query).bind(industryId) : env.DB.prepare(query);
	const result = await statement.all<IntegrationRow>();
	return result.results.map(toIntegrationData);
}

/** 发起 OAuth：生成 state（KV，10 分钟一次性）+ PKCE，返回平台授权 URL。 */
export async function createAuthorization(
	env: WorkerEnv,
	ctx: { platform: string; industryId: string; userId: string; traceId: string },
): Promise<string> {
	const provider = getProvider(ctx.platform);
	if (!provider.isConfigured(env)) {
		throw validationError(`平台 ${provider.displayName} 尚未配置接入凭证（X_CLIENT_ID / X_CLIENT_SECRET）。`);
	}

	const state = generateState();
	const codeVerifier = generateCodeVerifier();
	const codeChallenge = await deriveCodeChallenge(codeVerifier);
	const redirectUri = `${env.POSTIX_PUBLIC_URL.replace(/\/+$/, '')}/api/v1/integrations/callback/${ctx.platform}`;

	// state 绑定操作者与行业 + PKCE verifier；一次性消费（callback 读取后立即删除）
	await env.CACHE.put(
		`${STATE_KEY_PREFIX}${state}`,
		JSON.stringify({ platform: ctx.platform, industryId: ctx.industryId, userId: ctx.userId, codeVerifier }),
		{ expirationTtl: OAUTH_STATE_TTL_SECONDS },
	);

	return provider.buildAuthorizeUrl({ state, codeChallenge, redirectUri }, provider.credentials(env));
}

export type CallbackResult = {
	platform: string;
	accountName: string;
};

/** OAuth 回调：state 校验（一次性）→ 换 token → 拉账号信息 → 密文落库（幂等 upsert）。 */
export async function handleOAuthCallback(env: WorkerEnv, ctx: { platform: string; code: string; state: string }): Promise<CallbackResult> {
	const provider = getProvider(ctx.platform);
	const stateKey = `${STATE_KEY_PREFIX}${ctx.state}`;

	const stored = await env.CACHE.get(stateKey);
	if (!stored) {
		throw validationError('授权状态无效或已过期（state），请重新发起绑定。');
	}
	await env.CACHE.delete(stateKey); // 一次性消费，防重放

	const statePayload = JSON.parse(stored) as { platform: string; industryId: string; userId: string; codeVerifier: string };
	if (statePayload.platform !== ctx.platform) {
		throw validationError('授权状态与平台不匹配。');
	}

	const credentials = provider.credentials(env);
	const redirectUri = `${env.POSTIX_PUBLIC_URL.replace(/\/+$/, '')}/api/v1/integrations/callback/${ctx.platform}`;
	const tokenSet = await provider.exchangeCode({ code: ctx.code, codeVerifier: statePayload.codeVerifier, redirectUri }, credentials);
	const account = await provider.fetchAccountInfo(tokenSet.accessToken);

	const now = new Date().toISOString();
	const accessTokenEnc = await encryptSecret(env, tokenSet.accessToken);
	const refreshTokenEnc = tokenSet.refreshToken ? await encryptSecret(env, tokenSet.refreshToken) : null;

	await env.DB.prepare(
		`INSERT INTO px_integrations (
			id, industry_id, platform, platform_account_id, platform_account_name, platform_account_avatar,
			access_token_enc, refresh_token_enc, token_expires_at, scopes_granted, status,
			created_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
		ON CONFLICT (industry_id, platform, platform_account_id) DO UPDATE SET
			access_token_enc = excluded.access_token_enc,
			refresh_token_enc = excluded.refresh_token_enc,
			token_expires_at = excluded.token_expires_at,
			scopes_granted = excluded.scopes_granted,
			status = 'active',
			error_message = NULL,
			updated_at = excluded.updated_at,
			deleted_at = NULL`,
	)
		.bind(
			crypto.randomUUID(),
			statePayload.industryId,
			ctx.platform,
			account.accountId,
			account.name,
			account.avatarUrl ?? null,
			accessTokenEnc,
			refreshTokenEnc,
			tokenSet.expiresAt ?? null,
			tokenSet.scope ?? null,
			statePayload.userId,
			now,
			now,
		)
		.run();

	await env.DB.batch([
		insertAuditStatement(env, {
			industryId: statePayload.industryId,
			userId: statePayload.userId,
			action: 'integration.bind',
			entityType: 'integration',
			entityId: `${ctx.platform}:${account.accountId}`,
			afterJson: JSON.stringify({ name: account.name }),
			traceId: crypto.randomUUID(),
		}),
	]);

	return { platform: ctx.platform, accountName: account.name };
}

export type IntegrationTokens = {
	accessToken: string | null;
	refreshToken: string | null;
	expiresAt: string | null;
};

/** 读取集成（含解密 token）——仅 cron/刷新流程内部使用。 */
export async function loadIntegrationForPublish(
	env: WorkerEnv,
	integrationId: string,
): Promise<{
	row: IntegrationRow & { refresh_token_enc: string | null; access_token_enc: string | null };
	tokens: IntegrationTokens;
} | null> {
	const row = await env.DB.prepare(
		`SELECT id, industry_id, platform, platform_account_id, platform_account_name, platform_account_avatar,
			access_token_enc, refresh_token_enc, token_expires_at, status, error_message, created_at
		FROM px_integrations WHERE id = ? AND deleted_at IS NULL`,
	)
		.bind(integrationId)
		.first<IntegrationRow & { access_token_enc: string | null; refresh_token_enc: string | null }>();

	if (!row) {
		return null;
	}

	return {
		row,
		tokens: {
			accessToken: await decryptSecret(env, row.access_token_enc),
			refreshToken: await decryptSecret(env, row.refresh_token_enc),
			expiresAt: row.token_expires_at,
		},
	};
}

/** 平台 token 刷新后回写（密文），并复位集成状态。 */
export async function saveRefreshedTokens(
	env: WorkerEnv,
	ctx: { integrationId: string; accessToken: string; refreshToken?: string; expiresAt?: string; scope?: string },
): Promise<void> {
	const accessTokenEnc = await encryptSecret(env, ctx.accessToken);
	const refreshTokenEnc = ctx.refreshToken ? await encryptSecret(env, ctx.refreshToken) : null;

	await env.DB.prepare(
		`UPDATE px_integrations
		SET access_token_enc = ?, refresh_token_enc = COALESCE(?, refresh_token_enc), token_expires_at = ?, status = 'active', error_message = NULL, updated_at = ?
		WHERE id = ? AND deleted_at IS NULL`,
	)
		.bind(accessTokenEnc, refreshTokenEnc, ctx.expiresAt ?? null, new Date().toISOString(), ctx.integrationId)
		.run();
}

/** 手动刷新（管理端点）：读取 refresh token → provider 刷新 → 回写。 */
export async function refreshIntegration(
	env: WorkerEnv,
	ctx: { integrationId: string; industryId: string | null; userId: string; traceId: string },
): Promise<IntegrationData> {
	const loaded = await loadIntegrationForPublish(env, ctx.integrationId);
	if (!loaded) {
		throw notFoundError('Integration not found.');
	}
	if (ctx.industryId && loaded.row.industry_id !== ctx.industryId) {
		throw notFoundError('Integration not found.'); // 行业不匹配按不存在处理，不泄露存在性
	}
	if (!loaded.tokens.refreshToken) {
		throw conflictError('该绑定没有刷新令牌（offline.access 未授权），请解绑后重新绑定。');
	}

	const provider = getProvider(loaded.row.platform);
	const credentials = provider.credentials(env);
	try {
		const tokenSet = await provider.refreshAccessToken(loaded.tokens.refreshToken, credentials);
		await saveRefreshedTokens(env, {
			integrationId: ctx.integrationId,
			accessToken: tokenSet.accessToken,
			refreshToken: tokenSet.refreshToken,
			expiresAt: tokenSet.expiresAt,
			scope: tokenSet.scope,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await env.DB.prepare(`UPDATE px_integrations SET status = 'expired', error_message = ?, updated_at = ? WHERE id = ?`)
			.bind(message, new Date().toISOString(), ctx.integrationId)
			.run();
		throw conflictError(`刷新令牌失败：${message}`);
	}

	await env.DB.batch([
		insertAuditStatement(env, {
			industryId: loaded.row.industry_id,
			userId: ctx.userId,
			action: 'integration.refresh',
			entityType: 'integration',
			entityId: ctx.integrationId,
			traceId: ctx.traceId,
		}),
	]);

	return (await listIntegrationsById(env, ctx.integrationId))!;
}

async function listIntegrationsById(env: WorkerEnv, integrationId: string): Promise<IntegrationData | null> {
	const row = await env.DB.prepare(
		`SELECT id, industry_id, platform, platform_account_id, platform_account_name, platform_account_avatar, token_expires_at, status, error_message, created_at
		FROM px_integrations WHERE id = ? AND deleted_at IS NULL`,
	)
		.bind(integrationId)
		.first<IntegrationRow>();
	return row ? toIntegrationData(row) : null;
}

/** 解绑：软删除。 */
export async function deleteIntegration(
	env: WorkerEnv,
	ctx: { integrationId: string; industryId: string | null; userId: string; traceId: string },
): Promise<void> {
	const loaded = await loadIntegrationForPublish(env, ctx.integrationId);
	if (!loaded) {
		throw notFoundError('Integration not found.');
	}
	if (ctx.industryId && loaded.row.industry_id !== ctx.industryId) {
		throw notFoundError('Integration not found.');
	}

	await env.DB.batch([
		env.DB.prepare(
			`UPDATE px_integrations SET status = 'revoked', deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
		).bind(new Date().toISOString(), new Date().toISOString(), ctx.integrationId),
		insertAuditStatement(env, {
			industryId: loaded.row.industry_id,
			userId: ctx.userId,
			action: 'integration.unbind',
			entityType: 'integration',
			entityId: ctx.integrationId,
			traceId: ctx.traceId,
		}),
	]);
}
