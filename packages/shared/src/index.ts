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

// ---- 平台与集成（见 docs/01-design.md §7）----

export type PlatformId = 'x' | 'linkedin' | 'reddit';

/** 发布目标的按平台参数（M3：Reddit 版块；后续平台特殊参数也在此扩展） */
export type PostTargetOptions = {
	/** Reddit：目标版块（r/xxx，不带 r/ 前缀） */
	subreddit?: string;
};

/** 发布目标创建/更新项：contentOverride 为该平台独立文案（缺省用基础文案） */
export type PostTargetInput = {
	integrationId: string;
	contentOverride?: string;
	options?: PostTargetOptions;
};

/** GET /api/v1/platforms 响应元素 */
export type PlatformInfo = {
	platform: PlatformId;
	name: string;
	enabled: boolean; // 后台是否配置了该平台凭证
	maxChars: number;
	maxMedia: number;
};

export type IntegrationStatus = 'active' | 'expired' | 'revoked' | 'error';

/** GET /api/v1/integrations 响应元素（token 密文永不下发） */
export type IntegrationData = {
	id: string;
	industryId: string;
	platform: PlatformId;
	platformAccountId: string;
	platformAccountName: string | null;
	platformAccountAvatar: string | null;
	status: IntegrationStatus;
	errorMessage: string | null;
	tokenExpiresAt: string | null;
	createdAt: string;
};

/** POST /api/v1/integrations/:platform/authorize 响应 */
export type AuthorizeResult = { authorizeUrl: string };

// ---- 帖子（见 docs/01-design.md §5.2/§5.3）----

export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'partial' | 'failed' | 'cancelled';
export type TargetStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'cancelled';

export type PostTargetData = {
	id: string;
	platform: PlatformId;
	integrationId: string;
	integrationName: string | null; // 平台账号名（join 展示）
	status: TargetStatus;
	attemptCount: number;
	maxAttempts: number;
	nextAttemptAt: string | null;
	lastErrorCode: string | null;
	lastErrorMessage: string | null;
	needsReview: boolean;
	publishedAt: string | null;
	publishedUrl: string | null;
	contentOverride: string | null;
	subreddit: string | null;
};

export type PostData = {
	id: string;
	industryId: string;
	content: string;
	publishAt: string | null;
	status: PostStatus;
	createdAt: string;
	updatedAt: string;
	targets: PostTargetData[];
};

export type PostListItemData = {
	id: string;
	industryId: string;
	content: string; // 列表截断展示
	publishAt: string | null;
	status: PostStatus;
	targetCount: number;
	publishedCount: number;
	failedCount: number;
	createdAt: string;
};

/** POST /api/v1/posts 请求 */
export type PostCreateInput = {
	content: string;
	publishAt?: string | null; // UTC ISO；缺省 = 草稿（不入队）
	targets: PostTargetInput[];
};

/** PUT /api/v1/posts/:id 请求（仅 draft，或 scheduled 且全部 target 仍 pending） */
export type PostUpdateInput = {
	content: string;
	publishAt?: string | null;
	targets?: PostTargetInput[];
};

/** GET /api/v1/posts 查询参数 */
export type PostListQuery = {
	status?: PostStatus | 'all';
	page?: number;
	pageSize?: number;
};
