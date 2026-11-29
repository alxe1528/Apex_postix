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
 * LinkedIn 平台接入：OAuth 2.0（授权码，无 PKCE）+ OpenID Connect 身份 + /rest/posts 发布。
 * 凭证：Workers Secrets LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET（LinkedIn 开发者后台创建 App，
 * 产品勾选 "Share on LinkedIn" 与 "Sign In with LinkedIn using OpenID Connect"，
 * 回调 URL 登记 {POSTIX_PUBLIC_URL}/api/v1/integrations/callback/linkedin）。
 * 按官方文档实现，不复制任何第三方项目代码。
 *
 * 已知边界：消费级 App 的访问令牌有效期约 60 天且多数不带 refresh_token——
 * 到期后集成转 expired，用户在「平台账号」页重新绑定即可。
 */

const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const USERINFO_URL = 'https://api.linkedin.com/v2/userinfo';
const POSTS_URL = 'https://api.linkedin.com/rest/posts';
const ASSETS_URL = 'https://api.linkedin.com/rest/assets?action=registerUpload';
// LinkedIn-Version：REST API 版本头（每年两次滚动），升级时改这里
const LINKEDIN_VERSION = '202506';

const OAUTH_SCOPE = 'openid profile w_member_social';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // LinkedIn 图片上传上限 10MB

async function requestToken(body: Record<string, string>): Promise<TokenSet> {
	const response = await fetchWithTimeout(TOKEN_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(body).toString(),
	});
	const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;

	if (!response.ok || !payload || typeof payload.access_token !== 'string') {
		throw new ProviderError(`LinkedIn token endpoint failed (${response.status}): ${describeError(payload)}`, response.status);
	}

	return {
		accessToken: payload.access_token,
		refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : undefined,
		expiresAt: typeof payload.expires_in === 'number' ? new Date(Date.now() + payload.expires_in * 1000).toISOString() : undefined,
		scope: typeof payload.scope === 'string' ? payload.scope : undefined,
	};
}

async function fetchUserinfo(accessToken: string): Promise<{ sub: string; name?: string; picture?: string }> {
	const response = await fetchWithTimeout(USERINFO_URL, {
		headers: { authorization: `Bearer ${accessToken}` },
	});
	const payload = (await response.json().catch(() => null)) as { sub?: string; name?: string; picture?: string } | null;

	if (!response.ok || !payload?.sub) {
		throw new ProviderError(`LinkedIn userinfo failed (${response.status})`, response.status);
	}
	return { sub: payload.sub, name: payload.name, picture: payload.picture };
}

export const linkedinProvider: SocialProvider = {
	platform: 'linkedin',
	displayName: 'LinkedIn',
	limits: { maxChars: 3000, maxMedia: 5 },

	isConfigured(env: ProviderEnvAccess): boolean {
		return Boolean(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET);
	},

	credentials(env: ProviderEnvAccess): ProviderCredentials {
		if (!env.LINKEDIN_CLIENT_ID || !env.LINKEDIN_CLIENT_SECRET) {
			throw new ProviderError('LinkedIn credentials are not configured (LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET).');
		}
		return { clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET };
	},

	buildAuthorizeUrl({ state, redirectUri }, credentials): string {
		// LinkedIn 不支持 PKCE（机密客户端），codeChallenge 忽略
		const params = new URLSearchParams({
			response_type: 'code',
			client_id: credentials.clientId,
			redirect_uri: redirectUri,
			state,
			scope: OAUTH_SCOPE,
		});
		return `${AUTHORIZE_URL}?${params.toString()}`;
	},

	async exchangeCode({ code, redirectUri }, credentials): Promise<TokenSet> {
		return requestToken({
			grant_type: 'authorization_code',
			code,
			redirect_uri: redirectUri,
			client_id: credentials.clientId,
			client_secret: credentials.clientSecret,
		});
	},

	async refreshAccessToken(refreshToken): Promise<TokenSet> {
		return requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
	},

	async fetchAccountInfo(accessToken): Promise<AccountInfo> {
		const user = await fetchUserinfo(accessToken);
		return {
			accountId: user.sub,
			name: user.name ?? user.sub,
			avatarUrl: user.picture,
		};
	},

	async publish({ accessToken, content, mediaUrls }, credentials): Promise<PublishResult> {
		const user = await fetchUserinfo(accessToken);
		const authorUrn = `urn:li:person:${user.sub}`;

		// 媒体两步上传：registerUpload 拿 asset+uploadUrl → PUT 字节（仅图片）
		const mediaAssets: { id: string }[] = [];
		for (const mediaUrl of mediaUrls ?? []) {
			mediaAssets.push({ id: await uploadImage(accessToken, credentials, authorUrn, mediaUrl) });
		}

		const body: Record<string, unknown> = {
			author: authorUrn,
			commentary: content,
			visibility: 'PUBLIC',
			distribution: {
				feedDistribution: 'MAIN_FEED',
				targetEntities: [],
				thirdPartyDistributionEntities: [],
			},
			lifecycleState: 'PUBLISHED',
			isReshareDisabledByAuthor: false,
		};
		if (mediaAssets.length > 0) {
			body.content = { multimedia: mediaAssets };
		}

		const response = await fetchWithTimeout(POSTS_URL, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${accessToken}`,
				'content-type': 'application/json',
				'LinkedIn-Version': LINKEDIN_VERSION,
				'X-Restli-Protocol-Version': '2.0.0',
			},
			body: JSON.stringify(body),
		});

		if (!response.ok) {
			const payload = await response.json().catch(() => null);
			throw new ProviderError(`LinkedIn posts failed (${response.status}): ${describeError(payload)}`, response.status);
		}

		// 201 Created：帖子 URN 在 x-restli-id 响应头
		const postUrn = response.headers.get('x-restli-id') ?? '';
		if (!postUrn) {
			throw new ProviderError('LinkedIn posts succeeded but no post id returned.', undefined, 'RETRYABLE');
		}

		return {
			platformPostId: postUrn,
			url: `https://www.linkedin.com/feed/update/${encodeURIComponent(postUrn)}`,
		};
	},
};

/** LinkedIn 图片上传：registerUpload（recipe=feedshare-image）→ PUT 字节 → asset URN。 */
async function uploadImage(accessToken: string, _credentials: ProviderCredentials, ownerUrn: string, mediaUrl: string): Promise<string> {
	const registerResponse = await fetchWithTimeout(ASSETS_URL, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${accessToken}`,
			'content-type': 'application/json',
			'LinkedIn-Version': LINKEDIN_VERSION,
			'X-Restli-Protocol-Version': '2.0.0',
		},
		body: JSON.stringify({
			registerUploadRequest: {
				recipes: ['urn:li:digitalmediaRecipe:feedshare-image'],
				owner: ownerUrn,
				serviceRelationships: [
					{
						relationshipType: 'OWNER',
						identifier: 'urn:li:userGeneratedContent',
					},
				],
			},
		}),
	});

	const registerPayload = (await registerResponse.json().catch(() => null)) as {
		value?: {
			asset?: string;
			uploadMechanism?: {
				'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'?: { uploadUrl?: string; headers?: Record<string, string> };
			};
		};
	} | null;

	const uploadUrl = registerPayload?.value?.uploadMechanism?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']?.uploadUrl;
	const asset = registerPayload?.value?.asset;
	if (!registerResponse.ok || !uploadUrl || !asset) {
		throw new ProviderError(`LinkedIn registerUpload failed (${registerResponse.status})`, registerResponse.status);
	}

	// 拉取媒体字节 → PUT 上传（仅图片 ≤10MB）
	const mediaResponse = await fetchWithTimeout(mediaUrl, { method: 'GET' });
	if (!mediaResponse.ok) {
		throw new ProviderError(`媒体拉取失败（${mediaResponse.status}）：${mediaUrl}`, undefined, 'RETRYABLE');
	}
	const mediaBytes = new Uint8Array(await mediaResponse.arrayBuffer());
	if (mediaBytes.byteLength > MAX_IMAGE_BYTES) {
		throw new ProviderError(`媒体超出 LinkedIn 上传上限（10MB）：${mediaUrl}`, undefined, 'PERMANENT');
	}
	const mediaType = mediaResponse.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream';
	if (!mediaType.startsWith('image/')) {
		throw new ProviderError(`LinkedIn 上传仅支持图片，收到 ${mediaType}`, undefined, 'PERMANENT');
	}

	const uploadHeaders =
		registerPayload?.value?.uploadMechanism?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']?.headers ?? {};
	const putResponse = await fetchWithTimeout(uploadUrl, {
		method: 'PUT',
		headers: { ...uploadHeaders, 'content-type': mediaType },
		body: mediaBytes,
	});
	if (!putResponse.ok) {
		throw new ProviderError(`LinkedIn media PUT failed (${putResponse.status})`, putResponse.status);
	}

	return asset;
}
