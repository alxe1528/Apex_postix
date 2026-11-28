/** Worker 绑定与环境类型。secrets 为可选项：本地未配置时 worker 也能启动，M1 起逐步消费。 */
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

	// secrets（M1 起启用）
	/** WK 签发私钥对应的 Ed25519 公钥（base64 SPKI），用于 cross-token 验签 */
	CROSS_TOKEN_PUBLIC_KEY?: string;
	/** 平台 token 落库加密密钥（32 字节 base64） */
	ENCRYPTION_KEY?: string;
};
