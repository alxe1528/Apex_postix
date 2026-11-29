import type { PlatformId } from '@postix/shared';

/** 平台调用错误：携带 HTTP 状态与分类，cron 按分类走重试/转人工状态机。 */
export class ProviderError extends Error {
	constructor(
		message: string,
		readonly status?: number,
		readonly kind?: ErrorKind,
	) {
		super(message);
		this.name = 'ProviderError';
	}
}

export type ErrorKind = 'RETRYABLE' | 'AUTH' | 'PERMANENT' | 'TIMEOUT';

export type TokenSet = {
	accessToken: string;
	refreshToken?: string;
	expiresAt?: string; // UTC ISO
	scope?: string;
};

export type AccountInfo = {
	accountId: string;
	name: string;
	avatarUrl?: string;
};

export type PublishResult = {
	platformPostId: string;
	url?: string;
};

/** 平台凭证（Workers Secrets，按平台一组） */
export type ProviderCredentials = {
	clientId: string;
	clientSecret: string;
};

export type ProviderLimits = {
	maxChars: number;
	maxMedia: number;
};

/** 发布上下文：contentOverride 优先于基础文案；subreddit 等 by-platform 参数从 options 解出后传入。 */
export type PublishContext = {
	accessToken: string;
	content: string;
	subreddit?: string;
	mediaUrls?: string[];
};

/**
 * 平台接入抽象（文本发布；媒体上传 M4 扩展）。
 * 实现一律 fetch 直调平台 API，不引平台 Node SDK（Workers 兼容 + 体积）。
 * codeChallenge 对不支持 PKCE 的平台（LinkedIn/Reddit）由实现忽略。
 */
export interface SocialProvider {
	platform: PlatformId;
	displayName: string;
	limits: ProviderLimits;
	isConfigured(env: ProviderEnvAccess): boolean;
	credentials(env: ProviderEnvAccess): ProviderCredentials;
	/** OAuth 授权 URL（state 由调用方生成；PKCE 平台带 challenge）。 */
	buildAuthorizeUrl(ctx: { state: string; codeChallenge: string; redirectUri: string }, credentials: ProviderCredentials): string;
	/** 授权码换 token。 */
	exchangeCode(ctx: { code: string; codeVerifier: string; redirectUri: string }, credentials: ProviderCredentials): Promise<TokenSet>;
	refreshAccessToken(refreshToken: string, credentials: ProviderCredentials): Promise<TokenSet>;
	fetchAccountInfo(accessToken: string): Promise<AccountInfo>;
	publish(ctx: PublishContext, credentials: ProviderCredentials): Promise<PublishResult>;
}

/** env 访问子集（避免 provider 依赖完整 WorkerEnv） */
export type ProviderEnvAccess = {
	X_CLIENT_ID?: string;
	X_CLIENT_SECRET?: string;
	LINKEDIN_CLIENT_ID?: string;
	LINKEDIN_CLIENT_SECRET?: string;
	REDDIT_CLIENT_ID?: string;
	REDDIT_CLIENT_SECRET?: string;
};
