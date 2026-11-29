/** Worker 绑定与环境类型。secrets 为可选项：本地未配置时 worker 也能启动，对应能力降级（平台隐藏/验签 401）。 */
export type WorkerEnv = {
	// bindings（见 wrangler*.jsonc）
	DB: D1Database;
	MEDIA: R2Bucket;
	CACHE: KVNamespace;
	ASSETS: Fetcher;

	// vars
	APP_ENV: string;
	POSTIX_PUBLIC_URL: string;
	PX_CRON_BATCH_SIZE?: string;
	/** 分行业部署时限定本部署服务的行业（逗号分隔）；缺省 = 不限定（集中部署） */
	ALLOWED_INDUSTRIES?: string;
	/** 媒体公网访问基址（生产=R2 公开自定义域）；缺省回落 POSTIX_PUBLIC_URL（本地 dev 走 Worker /media 路由） */
	MEDIA_PUBLIC_URL?: string;
	/** 行业媒体配额（MB）；缺省不限 */
	PX_MEDIA_QUOTA_MB?: string;

	// secrets
	/** WK 签发私钥对应的 Ed25519 公钥（PEM 或裸 base64），用于 cross-token 验签（M1） */
	CROSS_TOKEN_PUBLIC_KEY?: string;
	/** 平台 token 落库加密密钥（32 字节 base64）（M2） */
	ENCRYPTION_KEY?: string;
	/** X 平台 OAuth 凭证（X 开发者后台 App）（M2） */
	X_CLIENT_ID?: string;
	X_CLIENT_SECRET?: string;
	/** LinkedIn 平台 OAuth 凭证（LinkedIn 开发者后台 App）（M3） */
	LINKEDIN_CLIENT_ID?: string;
	LINKEDIN_CLIENT_SECRET?: string;
	/** Reddit 平台 OAuth 凭证（Reddit 开发者后台 App，类型 installed/web app）（M3） */
	REDDIT_CLIENT_ID?: string;
	REDDIT_CLIENT_SECRET?: string;
};
