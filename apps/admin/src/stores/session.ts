import { defineStore } from 'pinia';
import type { CrossTokenPayload, IndustryScope } from '@postix/shared';
import { clearToken, decodeJwtPayload, loadIndustryId, loadToken, readTokenFromLocation, saveIndustryId, saveToken } from '../api/token';

/** scopes 中的行业条目（展示用）。 */
function industryOptions(scopes: IndustryScope[]): { id: string; name: string }[] {
	return scopes.flatMap((scope) => (scope.t === 'INDUSTRY' ? [{ id: scope.i, name: scope.n ?? scope.i }] : []));
}

/**
 * 会话 store：令牌来自 WK 签发的跨服务 JWT（postix 无独立登录）。
 * identity 仅做展示解码；授权判断全部在 Worker 侧验签完成。
 */
export const useSessionStore = defineStore('session', {
	state: () => ({
		token: null as string | null,
		identity: null as CrossTokenPayload | null,
		selectedIndustryId: loadIndustryId(),
	}),
	getters: {
		hasToken: (state) => Boolean(state.token),
		isPlatformLevel: (state) => state.identity?.scopes.some((scope) => scope.t === 'GLOBAL') ?? false,
		industries(): { id: string; name: string }[] {
			return this.identity ? industryOptions(this.identity.scopes) : [];
		},
		tokenExpiresAt: (state) => (state.identity?.exp ? new Date(state.identity.exp * 1000) : null),
	},
	actions: {
		/** 应用启动时调用：优先读取 URL fragment 中的新令牌，否则回退 localStorage。 */
		bootstrap() {
			this.applyToken(readTokenFromLocation() ?? loadToken() ?? null);
		},
		/** 应用粘贴/跳转带来的令牌并持久化；无效 JWT 结构视为无令牌。 */
		applyToken(token: string | null) {
			this.token = token;
			this.identity = token ? decodeJwtPayload<CrossTokenPayload>(token) : null;
			if (token) {
				saveToken(token);
			} else {
				clearToken();
			}
			this.normalizeIndustrySelection();
		},
		/** 行业选择：null = 平台级（仅 GLOBAL）或不指定（单行业由服务端自动解析）。 */
		selectIndustry(industryId: string | null) {
			this.selectedIndustryId = industryId;
			saveIndustryId(industryId);
		},
		logout() {
			clearToken();
			this.token = null;
			this.identity = null;
		},
		/** 令牌变化后校正已存行业：不在新范围内则清空。 */
		normalizeIndustrySelection() {
			if (this.selectedIndustryId && !this.industries.some((industry) => industry.id === this.selectedIndustryId)) {
				this.selectIndustry(null);
			}
		},
	},
});
