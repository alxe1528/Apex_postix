const TOKEN_STORAGE_KEY = 'postix_cross_token';
const INDUSTRY_STORAGE_KEY = 'postix_industry_id';

/** 401/无效令牌的 SPA 内事件（client.ts 派发，App.vue 监听后弹引导框）。 */
export const UNAUTHORIZED_EVENT = 'postix:unauthorized';

/**
 * 从 URL fragment（#token=...）读取 WK 签发的接入令牌并持久化，随后清除 URL 痕迹。
 * fragment 不会发送到服务器、不进服务器日志（见 docs/01-design.md §3.2）。
 */
export function readTokenFromLocation(): string | null {
	if (!location.hash.startsWith('#token=')) {
		return null;
	}

	const token = decodeURIComponent(location.hash.slice('#token='.length));
	if (!token) {
		return null;
	}

	saveToken(token);
	history.replaceState(null, '', location.pathname + location.search);
	return token;
}

export function saveToken(token: string): void {
	localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function loadToken(): string | null {
	return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function clearToken(): void {
	localStorage.removeItem(TOKEN_STORAGE_KEY);
}

/** 解码 JWT payload（不验签——SPA 只做展示，验签由 Worker 完成）。失败返回 null。 */
export function decodeJwtPayload<T>(token: string): T | null {
	const segments = token.split('.');
	if (segments.length !== 3) {
		return null;
	}

	try {
		const base64 = segments[1]!.replace(/-/g, '+').replace(/_/g, '/');
		const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
		return JSON.parse(atob(padded)) as T;
	} catch {
		return null;
	}
}

/** 当前行业选择（X-Industry-Id），localStorage 持久化；null = 未选择（平台级或单行业自动解析）。 */
export function saveIndustryId(industryId: string | null): void {
	if (industryId) {
		localStorage.setItem(INDUSTRY_STORAGE_KEY, industryId);
	} else {
		localStorage.removeItem(INDUSTRY_STORAGE_KEY);
	}
}

export function loadIndustryId(): string | null {
	return localStorage.getItem(INDUSTRY_STORAGE_KEY);
}
