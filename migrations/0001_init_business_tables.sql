-- postix 初始业务表（D1）。表结构见 docs/01-design.md §5。
-- 约定：业务表前缀 px_；全部带 industry_id 隔离；软删除 deleted_at；时间 UTC ISO 文本。

-- 平台账号绑定（OAuth 集成）
CREATE TABLE IF NOT EXISTS px_integrations (
	id                      TEXT PRIMARY KEY,
	industry_id             TEXT NOT NULL,
	platform                TEXT NOT NULL,
	platform_account_id     TEXT NOT NULL,
	platform_account_name   TEXT,
	platform_account_avatar TEXT,
	access_token_enc        TEXT,
	refresh_token_enc       TEXT,
	token_expires_at        TEXT,
	scopes_granted          TEXT,
	status                  TEXT NOT NULL DEFAULT 'active',
	error_message           TEXT,
	created_by              TEXT NOT NULL,
	created_at              TEXT NOT NULL,
	updated_at              TEXT NOT NULL,
	deleted_at              TEXT,
	UNIQUE (industry_id, platform, platform_account_id)
);
CREATE INDEX IF NOT EXISTS idx_integrations_industry ON px_integrations (industry_id, deleted_at);

-- 帖子主体
CREATE TABLE IF NOT EXISTS px_posts (
	id          TEXT PRIMARY KEY,
	industry_id TEXT NOT NULL,
	created_by  TEXT NOT NULL,
	content     TEXT NOT NULL,
	publish_at  TEXT,
	status      TEXT NOT NULL DEFAULT 'draft',
	created_at  TEXT NOT NULL,
	updated_at  TEXT NOT NULL,
	deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_posts_industry_time ON px_posts (industry_id, publish_at, deleted_at);

-- 发布队列：每平台一行（cron 扫描表）
CREATE TABLE IF NOT EXISTS px_post_targets (
	id                 TEXT PRIMARY KEY,
	post_id            TEXT NOT NULL,
	integration_id     TEXT NOT NULL,
	industry_id        TEXT NOT NULL,
	platform           TEXT NOT NULL,
	content_override   TEXT,
	media_ids          TEXT NOT NULL DEFAULT '[]',
	status             TEXT NOT NULL DEFAULT 'pending',
	attempt_count      INTEGER NOT NULL DEFAULT 0,
	max_attempts       INTEGER NOT NULL DEFAULT 5,
	next_attempt_at    TEXT,
	last_error_code    TEXT,
	last_error_message TEXT,
	needs_review       INTEGER NOT NULL DEFAULT 0,
	claimed_at         TEXT,
	claimed_by         TEXT,
	published_at       TEXT,
	published_url      TEXT,
	created_at         TEXT NOT NULL,
	updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_targets_queue ON px_post_targets (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_targets_post ON px_post_targets (post_id);
CREATE INDEX IF NOT EXISTS idx_targets_ind ON px_post_targets (industry_id, status);

-- 媒体
CREATE TABLE IF NOT EXISTS px_media (
	id          TEXT PRIMARY KEY,
	industry_id TEXT NOT NULL,
	uploaded_by TEXT NOT NULL,
	r2_key      TEXT NOT NULL,
	filename    TEXT NOT NULL,
	mime_type   TEXT NOT NULL,
	size_bytes  INTEGER NOT NULL,
	width       INTEGER,
	height      INTEGER,
	status      TEXT NOT NULL DEFAULT 'ready',
	created_at  TEXT NOT NULL,
	deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_media_industry ON px_media (industry_id, deleted_at);

-- 媒体引用（存储治理基础，M4 消费）
CREATE TABLE IF NOT EXISTS px_post_media_refs (
	id          TEXT PRIMARY KEY,
	media_id    TEXT NOT NULL,
	post_id     TEXT NOT NULL,
	target_id   TEXT NOT NULL,
	industry_id TEXT NOT NULL,
	created_at  TEXT NOT NULL,
	UNIQUE (target_id, media_id)
);
CREATE INDEX IF NOT EXISTS idx_refs_media ON px_post_media_refs (media_id);
CREATE INDEX IF NOT EXISTS idx_refs_industry ON px_post_media_refs (industry_id);

-- 审计日志
CREATE TABLE IF NOT EXISTS px_audit_logs (
	id          TEXT PRIMARY KEY,
	industry_id TEXT,
	user_id     TEXT,
	action      TEXT NOT NULL,
	entity_type TEXT NOT NULL,
	entity_id   TEXT NOT NULL,
	before_json TEXT,
	after_json  TEXT,
	ip_hash     TEXT,
	user_agent  TEXT,
	trace_id    TEXT,
	created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_industry_time ON px_audit_logs (industry_id, created_at);
