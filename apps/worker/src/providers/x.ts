import type { PlatformId } from '@postix/shared';
import {
	ProviderError,
	type ProviderEnvAccess,
	type ProviderCredentials,
	type SocialProvider,
	type TokenSet,
	type AccountInfo,
	type PublishResult,
} from './types';

/**
 * X（Twitter）平台接入：OAuth 2.0 Authorization Code + PKCE，API v2。
 * 凭证：Workers Secrets X_CLIENT_ID / X_CLIENT_SECRET（X 开发者后台创建 App，
 * 回调 URL 登记 {POSTIX_PUBLIC_URL}/api/v1/integrations/callback/x）。
 * 参考 X 官方文档实现，不复制任何第三方项目代码。
 */

const AUTHORIZE_URL = 'https://twitter.com/i/oauth2/authorize';
const TOKEN_URL = 'https://api.twitter.com/2/oauth2/token';
const USERS_ME_URL = 'https://api.twitter.com/2/users/me?user.fields=profile_image_url';
const TWEETS_URL = 'https://api.twitter.com/2/tweets';

const OAUTH_SCOPE = 'tweet.read tweet.write users.read offline.access';
const REQUEST_TIMEOUT_MS = 15_000;

function basicAuthHeader(credentials: ProviderCredentials): string {
	return `Basic ${btoa(`${encodeURIComponent(credentials.clientId)}:${encodeURIComponent(credentials.clientSecret)}`)}`;
}

async function requestToken(body: Record<string, string>, credentials: ProviderCredentials): Promise<TokenSet> {
	// 公共客户端（无 secret）走 body 传 client_id；机密客户端走 Basic 头
	const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
	const form = new URLSearchParams(body);
	if (credentials.clientSecret) {
		headers.authorization = basicAuthHeader(credentials);
	} else {
		form.set('client_id', credentials.clientId);
	}

	const response = await fetchWithTimeout(TOKEN_URL, {
		method: 'POST',
		headers,
		body: form.toString(),
	});
	const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;

	if (!response.ok || !payload || typeof payload.access_token !== 'string') {
		throw new ProviderError(`X token endpoint failed (${response.status}): ${describeError(payload)}`, response.status);
	}

	return {
		accessToken: payload.access_token,
		refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : undefined,
		expiresAt: typeof payload.expires_in === 'number' ? new Date(Date.now() + payload.expires_in * 1000).toISOString() : undefined,
		scope: typeof payload.scope === 'string' ? payload.scope : undefined,
	};
}

export const xProvider: SocialProvider = {
	platform: 'x',
	displayName: 'X（Twitter）',
	limits: { maxChars: 280, maxMedia: 4 },

	isConfigured(env: ProviderEnvAccess): boolean {
		return Boolean(env.X_CLIENT_ID && env.X_CLIENT_SECRET);
	},

	credentials(env: ProviderEnvAccess): ProviderCredentials {
		if (!env.X_CLIENT_ID || !env.X_CLIENT_SECRET) {
			throw new ProviderError('X platform credentials are not configured (X_CLIENT_ID / X_CLIENT_SECRET).');
		}
		return { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET };
	},

	buildAuthorizeUrl({ state, codeChallenge, redirectUri }, credentials): string {
		const params = new URLSearchParams({
			response_type: 'code',
			client_id: credentials.clientId,
			redirect_uri: redirectUri,
			scope: OAUTH_SCOPE,
			state,
			code_challenge: codeChallenge,
			code_challenge_method: 'S256',
		});
		return `${AUTHORIZE_URL}?${params.toString()}`;
	},

	async exchangeCode({ code, codeVerifier, redirectUri }, credentials): Promise<TokenSet> {
		return requestToken(
			{
				grant_type: 'authorization_code',
				code,
				redirect_uri: redirectUri,
				code_verifier: codeVerifier,
				client_id: credentials.clientId,
			},
			credentials,
		);
	},

	async refreshAccessToken(refreshToken, credentials): Promise<TokenSet> {
		return requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: credentials.clientId }, credentials);
	},

	async fetchAccountInfo(accessToken): Promise<AccountInfo> {
		const response = await fetchWithTimeout(USERS_ME_URL, {
			headers: { authorization: `Bearer ${accessToken}` },
		});
		const payload = (await response.json().catch(() => null)) as {
			data?: { id: string; name: string; username: string; profile_image_url?: string };
		} | null;

		if (!response.ok || !payload?.data) {
			throw new ProviderError(`X users/me failed (${response.status})`, response.status);
		}

		return {
			accountId: payload.data.id,
			name: `@${payload.data.username}`,
			avatarUrl: payload.data.profile_image_url,
		};
	},

	async publish({ accessToken, content }): Promise<PublishResult> {
		const response = await fetchWithTimeout(TWEETS_URL, {
			method: 'POST',
			headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
			body: JSON.stringify({ text: content }),
		});
		const payload = (await response.json().catch(() => null)) as { data?: { id: string } } | null;

		if (!response.ok || !payload?.data?.id) {
			throw new ProviderError(`X tweets failed (${response.status}): ${describeError(payload)}`, response.status);
		}

		return {
			platformPostId: payload.data.id,
			url: `https://x.com/i/web/status/${payload.data.id}`,
		};
	},
};

/** 统一带超时的 fetch（AbortError → ProviderError TIMEOUT 分类）。 */
export async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
	try {
		return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
	} catch (error) {
		if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
			throw new ProviderError('Platform request timed out.', undefined, 'TIMEOUT');
		}
		throw new ProviderError(error instanceof Error ? error.message : 'Platform request failed.', undefined, 'RETRYABLE');
	}
}

function describeError(payload: unknown): string {
	if (payload && typeof payload === 'object' && 'error_description' in payload) {
		return String((payload as Record<string, unknown>).error_description);
	}
	if (payload && typeof payload === 'object' && 'detail' in payload) {
		return String((payload as Record<string, unknown>).detail);
	}
	return 'unknown error';
}

export function classifyProviderError(error: unknown): 'RETRYABLE' | 'AUTH' | 'PERMANENT' | 'TIMEOUT' {
	if (error instanceof ProviderError) {
		if (error.kind) {
			return error.kind;
		}
		if (error.status === 401 || error.status === 403) {
			return 'AUTH';
		}
		if (error.status === 429 || (error.status !== undefined && error.status >= 500)) {
			return 'RETRYABLE';
		}
		return 'PERMANENT';
	}
	return 'RETRYABLE';
}

export function providerDisplayName(platform: string): string {
	return platform === 'x' ? xProvider.displayName : platform;
}

export type { PlatformId };
