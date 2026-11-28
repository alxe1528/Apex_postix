import type { CrossTokenPayload, IndustryScope } from '@postix/shared';
import { industryForbiddenError } from '../errors';

type IndustryScopeEntry = Extract<IndustryScope, { t: 'INDUSTRY' }>;

function industryEntries(scopes: IndustryScope[]): IndustryScopeEntry[] {
	return scopes.filter((scope): scope is IndustryScopeEntry => scope.t === 'INDUSTRY' && Boolean(scope.i));
}

/**
 * 行业范围解析（移植 WK session-service 的纯函数，约定保持一致：
 * "后台接口不能信任前端传来的行业"——X-Industry-Id 只是选择，授权只看 JWT scopes）。
 */

/** GLOBAL 可跨全行业；INDUSTRY 只允许显式授权的行业。 */
export function canAccessIndustry(scopes: IndustryScope[], industryId: string): boolean {
	if (scopes.some((scope) => scope.t === 'GLOBAL')) {
		return true;
	}

	return scopes.some((scope) => scope.t === 'INDUSTRY' && scope.i === industryId);
}

/**
 * 解析本次操作的行业。返回 null 表示平台级查询（跨行业聚合，仅 GLOBAL 账号省略 X-Industry-Id 时）。
 * 非全局账号只有在唯一行业授权时才允许省略；多行业必须显式指定。
 */
export function resolveIndustryScope(scopes: IndustryScope[], requestedIndustryId: string | null): string | null {
	const industryId = requestedIndustryId?.trim() || null;
	if (!industryId) {
		if (scopes.some((scope) => scope.t === 'GLOBAL')) {
			return null;
		}

		const industryScopes = industryEntries(scopes);
		if (industryScopes.length === 1) {
			return industryScopes[0]!.i;
		}

		throw industryForbiddenError('An explicit industry is required for this account.');
	}

	if (!canAccessIndustry(scopes, industryId)) {
		throw industryForbiddenError('You do not have access to this industry.');
	}

	return industryId;
}

/**
 * 部署级限制（docs/01-design.md §11.1 分行业部署）：ALLOWED_INDUSTRIES 配置时，
 * 行业必须在其列表内；该部署下平台级查询也不允许（数据可能跨行业）。
 */
export function assertDeploymentAllowsIndustry(resolvedIndustryId: string | null, allowedIndustries: string[]): void {
	if (allowedIndustries.length === 0) {
		return; // 未配置 = 集中部署，不限制
	}

	if (!resolvedIndustryId || !allowedIndustries.includes(resolvedIndustryId)) {
		throw industryForbiddenError('This deployment does not serve the requested industry.');
	}
}

/** JWT payload 中的行业名映射（展示用）。 */
export function industryDisplayName(payload: CrossTokenPayload, industryId: string): string | undefined {
	const scope = payload.scopes.find((scope) => scope.t === 'INDUSTRY' && scope.i === industryId);
	return scope?.t === 'INDUSTRY' ? scope.n : undefined;
}
