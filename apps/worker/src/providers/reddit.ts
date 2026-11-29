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
 * Reddit 平台接入：OAuth 2.0（授权码，Basic 认证，无 PKCE）+ /api/submit 自发帖。
 * 凭证：Workers Secrets REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET（Reddit 开发者后台创建 app，
 * 类型选 "web app"，回调 URL 登记 {POSTIX_PUBLIC_URL}/api/v1/integrations/callback/reddit）。
 * 按官方文档实现，不复制任何第三方项目代码。
 *
 * 发帖语义：Reddit 帖子 = 标题 + 正文。本文案约定：
 *   - 标题 = 文案第一行（截到 300 字符）
 *   - 正文 = 其余行；只有一行时正文为空（仅标题帖）
 *   - 版块（subreddit）由创建帖子时按目标指定（px_post_targets.options.subreddit）
 */

const AUTHORIZE_URL = 'https://www.reddit.com/api/v1/authorize';
const TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const ME_URL = 'https://oauth.reddit.com/api/v1/me';
const SUBMIT_URL = 'https://oauth.reddit.com/api/submit';

const OAUTH_SCOPE = 'identity submit';
const USER_AGENT = 'postix/0.1 (apex-social-workbench)';
const TITLE_MAX_CHARS = 300;

function basicAuthHeader(credentials: ProviderCredentials): string {
	return `Basic ${btoa(`${credentials.clientId}:${credentials.clientSecret}`)}`;
}

async function requestToken(body: Record<string, string>, credentials: ProviderCredentials): Promise<TokenSet> {
	const response = await fetchWithTimeout(TOKEN_URL, {
		method: 'POST',
		headers: {
			authorization: basicAuthHeader(credentials),
			'content-type': 'application/x-www-form-urlencoded',
			'user-agent': USER_AGENT,
		},
		body: new URLSearchParams(body).toString(),
	});
	const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;

	if (!response.ok || !payload || typeof payload.access_token !== 'string') {
		throw new ProviderError(`Reddit token endpoint failed (${response.status}): ${describeError(payload)}`, response.status);
	}

	return {
		accessToken: payload.access_token,
		refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : undefined,
		expiresAt: typeof payload.expires_in === 'number' ? new Date(Date.now() + payload.expires_in * 1000).toISOString() : undefined,
		scope: typeof payload.scope === 'string' ? payload.scope : undefined,
	};
}

/** 文案 → 标题/正文拆分（首行为标题）。 */
export function splitTitleAndBody(content: string): { title: string; text: string } {
	const newlineIndex = content.indexOf('\n');
	if (newlineIndex === -1) {
		return { title: content.slice(0, TITLE_MAX_CHARS), text: '' };
	}

	const title = content.slice(0, newlineIndex).slice(0, TITLE_MAX_CHARS) || '(no title)';
	const text = content.slice(newlineIndex + 1).trim();
	return { title, text };
}

export const redditProvider: SocialProvider = {
	platform: 'reddit',
	displayName: 'Reddit',
	limits: { maxChars: 40000, maxMedia: 20 },

	isConfigured(env: ProviderEnvAccess): boolean {
		return Boolean(env.REDDIT_CLIENT_ID && env.REDDIT_CLIENT_SECRET);
	},

	credentials(env: ProviderEnvAccess): ProviderCredentials {
		if (!env.REDDIT_CLIENT_ID || !env.REDDIT_CLIENT_SECRET) {
			throw new ProviderError('Reddit credentials are not configured (REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET).');
		}
		return { clientId: env.REDDIT_CLIENT_ID, clientSecret: env.REDDIT_CLIENT_SECRET };
	},

	buildAuthorizeUrl({ state, redirectUri }, credentials): string {
		// Reddit 不支持 PKCE，codeChallenge 忽略；duration=permanent 换取 refresh_token
		const params = new URLSearchParams({
			client_id: credentials.clientId,
			response_type: 'code',
			state,
			redirect_uri: redirectUri,
			scope: OAUTH_SCOPE,
			duration: 'permanent',
		});
		return `${AUTHORIZE_URL}?${params.toString()}`;
	},

	async exchangeCode({ code, redirectUri }, credentials): Promise<TokenSet> {
		return requestToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }, credentials);
	},

	async refreshAccessToken(refreshToken, credentials): Promise<TokenSet> {
		return requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken }, credentials);
	},

	async fetchAccountInfo(accessToken): Promise<AccountInfo> {
		const response = await fetchWithTimeout(ME_URL, {
			headers: { authorization: `Bearer ${accessToken}`, 'user-agent': USER_AGENT },
		});
		const payload = (await response.json().catch(() => null)) as { id?: string; name?: string; icon_img?: string } | null;

		if (!response.ok || !payload?.id || !payload.name) {
			throw new ProviderError(`Reddit /api/v1/me failed (${response.status})`, response.status);
		}

		return {
			accountId: payload.id,
			name: `u/${payload.name}`,
			avatarUrl: payload.icon_img || undefined,
		};
	},

	async publish({ accessToken, content, subreddit }): Promise<PublishResult> {
		if (!subreddit) {
			// 服务层已校验；兜底防御（Reddit 侧必须指定版块）
			throw new ProviderError('Reddit publish requires a subreddit.', undefined, 'PERMANENT');
		}

		const { title, text } = splitTitleAndBody(content);
		const response = await fetchWithTimeout(SUBMIT_URL, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${accessToken}`,
				'content-type': 'application/x-www-form-urlencoded',
				'user-agent': USER_AGENT,
			},
			body: new URLSearchParams({
				sr: subreddit,
				kind: 'self',
				title,
				text,
				api_type: 'json',
			}).toString(),
		});

		const payload = (await response.json().catch(() => null)) as {
			json?: { errors?: unknown[][]; data?: { id?: string; url?: string } };
		} | null;
		if (!response.ok || !payload?.json?.data?.id) {
			const errors = payload?.json?.errors;
			const detail = Array.isArray(errors) && errors.length > 0 ? JSON.stringify(errors[0]) : describeError(payload);
			throw new ProviderError(`Reddit submit failed (${response.status}): ${detail}`, response.status);
		}

		return {
			platformPostId: payload.json.data.id,
			url: payload.json.data.url ?? `https://www.reddit.com/comments/${payload.json.data.id}/`,
		};
	},
};
