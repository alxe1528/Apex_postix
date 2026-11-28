import { defineStore } from 'pinia';
import { clearToken, loadToken, readTokenFromLocation } from '../api/token';

/**
 * 会话 store：令牌来自 WK 签发的跨服务 JWT（postix 无独立登录）。
 * M1 起扩展：解析 payload（scopes/perms）、行业切换、过期引导。
 */
export const useSessionStore = defineStore('session', {
	state: () => ({
		token: null as string | null,
	}),
	getters: {
		hasToken: (state) => Boolean(state.token),
	},
	actions: {
		/** 应用启动时调用：优先读取 URL fragment 中的新令牌，否则回退 localStorage。 */
		bootstrap() {
			this.token = readTokenFromLocation() ?? loadToken();
		},
		logout() {
			clearToken();
			this.token = null;
		},
	},
});
