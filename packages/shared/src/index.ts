// postix 共享契约包：Admin SPA 与 Worker 共用的请求/响应类型。
// 修改字段遵循 APEX 约定（见 docs/01-design.md §9）：类型 → API 函数 → 组件 → 路由校验 → domain。

/** 统一成功信封（对齐 WK /api 契约） */
export type ApiOk<T> = { ok: true; data: T; traceId: string };

/** 统一错误信封 */
export type ApiErr = { ok: false; error: { code: string; message: string }; traceId: string };

export type ApiResponse<T> = ApiOk<T> | ApiErr;

// ---- 跨服务鉴权（见 docs/01-design.md §3.4 / §4）----

/** 数据范围：GLOBAL 跨全行业 / INDUSTRY 单行业授权（可多条）。n 为行业名，由签发端填充、仅展示用。 */
export type IndustryScope = { t: 'GLOBAL' } | { t: 'INDUSTRY'; i: string; n?: string };

/** WK 签发的跨服务 JWT payload（Ed25519 / EdDSA 签名，postix 只持公钥验签） */
export type CrossTokenPayload = {
	sub: string; // wk_user_id
	name: string;
	roles: string[];
	perms: string[]; // social:view / social:post / social:integration:manage
	scopes: IndustryScope[];
	iat: number;
	exp: number;
};

/** postix 权限码（WK auth_permissions 中的码，随 JWT 下发） */
export const SOCIAL_PERMISSIONS = {
	view: 'social:view',
	post: 'social:post',
	integrationManage: 'social:integration:manage',
} as const;

/** GET /api/v1/me 响应 */
export type MeResponseData = {
	user: { id: string; name: string };
	perms: string[];
	scopes: IndustryScope[];
	platformLevel: boolean; // 是否有 GLOBAL 范围（可做平台级跨行业查询）
	exp: number;
};
