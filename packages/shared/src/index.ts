// postix 共享契约包：Admin SPA 与 Worker 共用的请求/响应类型。
// 修改字段遵循 APEX 约定（见 docs/01-design.md §9）：类型 → API 函数 → 组件 → 路由校验 → domain。

/** 统一成功信封（对齐 WK /api 契约） */
export type ApiOk<T> = { ok: true; data: T; traceId: string };

/** 统一错误信封 */
export type ApiErr = { ok: false; error: { code: string; message: string }; traceId: string };

export type ApiResponse<T> = ApiOk<T> | ApiErr;

// ---- M1 起补充（见 docs/01-design.md §3.4 / §4）----

/** WK 签发的跨服务 JWT payload（Ed25519 签名，postix 只持公钥验签） */
export type IndustryScope = { t: 'GLOBAL' } | { t: 'INDUSTRY'; i: string };

export type CrossTokenPayload = {
	sub: string; // wk_user_id
	name: string;
	roles: string[];
	perms: string[]; // social:view / social:post / social:integration:manage
	scopes: IndustryScope[];
	iat: number;
	exp: number;
};
