import {
	ProviderError,
	type ProviderEnvAccess,
	type ProviderCredentials,
	type SocialProvider,
	type TokenSet,
	type AccountInfo,
	type PublishResult,
} from './types';
import { describeError, fetchWithTimeout } from './http';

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
const MEDIA_UPLOAD_URL = 'https://upload.twitter.com/2/media/upload';

const OAUTH_SCOPE = 'tweet.read tweet.write users.read offline.access';
const MAX_MEDIA_BYTES = 5 * 1024 * 1024; // X v2 简单上传上限 5MB/张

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

	async publish({ accessToken, content, mediaUrls }): Promise<PublishResult> {
		// 媒体先上传 X 取 media_key（v2 简单上传，multipart 单段，仅图片 ≤5MB）
		const mediaKeys: string[] = [];
		for (const mediaUrl of mediaUrls ?? []) {
			mediaKeys.push(await uploadMedia(accessToken, mediaUrl));
		}

		const body: Record<string, unknown> = { text: content };
		if (mediaKeys.length > 0) {
			body.media = { media_ids: mediaKeys };
		}

		const response = await fetchWithTimeout(TWEETS_URL, {
			method: 'POST',
			headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
			body: JSON.stringify(body),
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

/** 拉取媒体字节 → X v2 media upload（multipart 简单上传）→ media_key。 */
async function uploadMedia(accessToken: string, mediaUrl: string): Promise<string> {
	const mediaResponse = await fetchWithTimeout(mediaUrl, { method: 'GET' });
	if (!mediaResponse.ok) {
		throw new ProviderError(`媒体拉取失败（${mediaResponse.status}）：${mediaUrl}`, undefined, 'RETRYABLE');
	}
	const mediaBytes = new Uint8Array(await mediaResponse.arrayBuffer());
	if (mediaBytes.byteLength > MAX_MEDIA_BYTES) {
		throw new ProviderError(`媒体超出 X 上传上限（5MB）：${mediaUrl}`, undefined, 'PERMANENT');
	}
	const mediaType = mediaResponse.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream';
	if (!mediaType.startsWith('image/')) {
		throw new ProviderError(`X 简单上传仅支持图片，收到 ${mediaType}`, undefined, 'PERMANENT');
	}

	const form = new FormData();
	form.set('media_category', 'tweet_image');
	form.set('media', new Blob([mediaBytes], { type: mediaType }));

	const response = await fetchWithTimeout(MEDIA_UPLOAD_URL, {
		method: 'POST',
		headers: { authorization: `Bearer ${accessToken}` },
		body: form,
	});
	const payload = (await response.json().catch(() => null)) as { data?: { id?: string; media_key?: string } } | null;

	if (!response.ok || !payload?.data?.media_key) {
		throw new ProviderError(`X media upload failed (${response.status}): ${describeError(payload)}`, response.status);
	}
	return payload.data.media_key;
}
