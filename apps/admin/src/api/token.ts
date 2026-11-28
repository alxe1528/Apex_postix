const TOKEN_STORAGE_KEY = 'postix_cross_token';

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
