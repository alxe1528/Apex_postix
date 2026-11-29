# postix 详细设计文档

> 版本：v0.2 · 日期：2026-11-28
> 定位：参考开源项目 Postiz（AGPL-3.0）的重写型精简版，部署在 Cloudflare Workers 的多行业社媒定时发布工具。
> 状态：**设计主体已确认（D1 前端栈定案），M0 工程骨架已落地**。待确认决策见 §14.1；开发进度见 [03-development-plan-and-progress.md](./03-development-plan-and-progress.md)。

---

## 0. 文档目录

1. [项目概述与边界](#1-项目概述与边界)
2. [总体架构](#2-总体架构)
3. [与 WK 后端的鉴权对接](#3-与-wk-后端的鉴权对接)
4. [多行业多用户模型](#4-多行业多用户模型)
5. [数据库设计（D1）](#5-数据库设计d1)
6. [发布队列与调度设计](#6-发布队列与调度设计)
7. [平台接入层（Provider）](#7-平台接入层provider)
8. [媒体库设计](#8-媒体库设计)
9. [API 设计](#9-api-设计)
10. [前端设计（Admin SPA）](#10-前端设计admin-spa)
11. [部署拓扑与配置](#11-部署拓扑与配置)
12. [安全设计](#12-安全设计)
13. [里程碑规划](#13-里程碑规划)
14. [风险与待确认决策](#14-风险与待确认决策)

---

## 1. 项目概述与边界

### 1.1 目标

- 多行业、多用户：完全对接 WK 后端（apex_workers_develop）的用户/角色/权限/行业数据范围模型，不建独立用户体系。
- 社媒账号绑定（OAuth）、内容编辑、定时发布、失败重试与人工重发、媒体库。
- 完全跑在 Cloudflare 免费计划能力上：D1 + R2 + KV + Cron Triggers + Workers Assets。**不使用** Queues / Workflows / Hyperdrive / Durable Objects。
- 支持两种部署拓扑：集中部署（一套服务所有行业）与分行业部署（每行业一套，可跨 Cloudflare 账号），同一份代码。

### 1.2 非目标（明确砍掉，来自 Postiz 功能裁剪）

| 砍掉项                                 | 理由                                |
| -------------------------------------- | ----------------------------------- |
| Temporal / Workflows / Queues          | 用 D1 队列 + Cron 替代（见 §6）     |
| 独立用户/组织/订阅体系                 | 复用 WK；B2B 自用无计费             |
| AI 文案助手 / Mastra / CopilotKit      | 后置，未来如需再单独设计            |
| 视频转码 / 剪辑 / AI 视频生成          | 需要外部 GPU 服务，当前无此需求     |
| 图片自动压缩（CF Images）              | v1 原图透传，平台自行压缩；后置优化 |
| 多组织层级、团队席位、Canva/浏览器扩展 | 超出范围                            |
| 多语言 i18n                            | 界面中文即可                        |

### 1.3 与 Postiz 的关系（许可合规策略）

- **不复制 Postiz 代码**。仅将其 36 个 provider 作为"平台 API 用法参考"，实现时以各平台官方文档为准（OAuth/REST 用法本身不受版权保护）。
- 代码所有权归本项目，可采用自有许可。
- **商标提示**：内部代号 `postix` 与产品名 Postiz 相近。内部使用无碍；若未来开源或对外商用，建议改名（如 `apex-social` 等），并在 README 声明与 Postiz 项目无关。

### 1.4 工程信息

- 项目目录：`apex_src/apex_workers_postix`（独立 git 仓库）
- 项目名：`postix`；表前缀 `px_`
- Node：使用 Apex 根目录内置 Node 22（`engines: >=22 <23`），包管理 npm workspaces（对齐 WK，不引入 pnpm）
- 交流、注释、文档全部中文

---

## 2. 总体架构

### 2.1 形态：单 Worker

```
浏览器(Admin SPA, 同源)
   │  Authorization: Bearer <跨服务JWT>
   ▼
┌─────────────────────────── postix Worker ───────────────────────────┐
│  Assets(SPA静态产物)  +  /api/v1/* (Hono)  +  scheduled() 每分钟     │
│      │                        │                       │              │
│      │                   domain 层               发布调度器          │
│      ▼                        ▼                       ▼              │
│     R2(媒体)               D1(业务数据)          各平台 HTTP API      │
└─────────────────────────────────────────────────────────────────────┘
            │ 服务器间 fetch（无 CORS 问题）
            ▼
     WK Worker（仅令牌交换端点）
```

- 浏览器只访问 postix 一个域：**应用内零 CORS**。
- postix Worker ↔ WK Worker：服务器对服务器，CORS 不适用。
- KV 用于 OAuth state（自动过期）等临时数据，不承载业务状态。

### 2.2 monorepo 结构（对齐 apex_workers_develop 习惯）

```
apex_workers_postix/
├── CLAUDE.md
├── package.json               # npm workspaces 根（workspaces: apps/* + packages/*）
├── wrangler.jsonc             # local（main 指向 apps/worker/src/index.ts）
├── wrangler-staging.jsonc     # staging 占位（部署前回填资源 ID）
├── wrangler-production.jsonc  # production 占位（部署前回填资源 ID）
├── tsconfig.json              # worker/shared 共用（admin 独立 tsconfig）
├── eslint.config.js           # flat config（对齐 WK）
├── vitest.config.mts          # @cloudflare/vitest-plugin（workers 运行时）
├── public/                    # Admin SPA 构建产物（内容不进 Git）
├── apps/
│   ├── worker/
│   │   ├── src/
│   │   │   ├── index.ts       # Hono 入口 + scheduled 处理器
│   │   │   ├── env.ts         # bindings/secrets 类型
│   │   │   ├── http.ts        # 统一信封 ok()/fail() + traceId
│   │   │   ├── errors.ts      # ApiError（字面量状态码联合）
│   │   │   ├── auth/          # JWT 验签、scope 解析（含 WK 纯函数移植）
│   │   │   ├── middleware/    # 鉴权、行业解析、权限、错误、追踪
│   │   │   ├── routes/        # admin-*.ts 风格路由（只做校验分发）
│   │   │   ├── domain/        # 业务 service（SQL 全在这里）
│   │   │   ├── providers/     # 平台 provider：x.ts / linkedin.ts / reddit.ts ...
│   │   │   ├── cron/          # 发布调度器
│   │   │   └── crypto/        # AES-GCM 加解密、Ed25519 验签封装
│   │   ├── migrations/        # D1 migration（只新增不改已发布）
│   │   └── test/              # vitest（workers 运行时）
│   └── admin/                 # Vue 3 + Vite + Element Plus（全量引入）+ Pinia
│       └── src/               # 构建产物输出到根 public/
├── packages/
│   └── shared/                # 请求/响应契约类型（Admin 与 Worker 共用）
└── docs/
    ├── 01-design.md           # 本文档
    ├── 02-skeleton-plan.md    # M0 骨架规格（含落地差异记录）
    └── 03-development-plan-and-progress.md   # 开发进度事实来源
```

### 2.3 技术选型

| 层       | 选型                                      | 理由                             |
| -------- | ----------------------------------------- | -------------------------------- |
| 运行时   | Cloudflare Workers（免费计划）            | D1/KV/R2/Cron/Assets 全免费可用  |
| 路由     | Hono                                      | 同 WK                            |
| 校验     | Zod                                       | 同 WK                            |
| 数据访问 | 裸 SQL，`?` 占位 + `.bind()`              | 同 WK 约定，不引入 ORM           |
| JWT 验签 | jose（Ed25519）                           | WebCrypto 原生，Workers 兼容     |
| 对称加密 | WebCrypto AES-GCM                         | 平台 token 落库加密              |
| 前端     | Vue 3 + Element Plus + Pinia + Vue Router | 与 WK Admin 同栈，复用经验与模式 |
| 测试     | vitest + @cloudflare/vitest-plugin        | 同 WK                            |

---

## 3. 与 WK 后端的鉴权对接

### 3.1 结论

WK 管理会话是"不透明 token（存 D1 哈希）+ HttpOnly Cookie（`wk_admin_session`，SameSite=Lax）"，跨域带不动、也无法本地验签。因此采用**跨服务 JWT**方案：

```
用户已在 WK Admin 后台登录（同源，cookie 正常携带）
  → WK Admin SPA 点击"社媒工作台"（或 postix 登录页发起跳转）
  → WK: POST /api/admin/v1/auth/cross-token     ← WK 侧唯一新增端点
  ← { token, expiresAt }                        # Ed25519 签名 JWT，默认 12h
  → WK 前端 window.open('https://<postix域>/#token=...')
  → postix SPA 读取 URL fragment 存 localStorage，之后每次请求带
     Authorization: Bearer <token>
  → postix Worker 用公钥本地验签（jose），零回源
```

### 3.2 登录体验（用户视角）

postix **没有自己的登录页和账号体系**。"登录 postix" = 携带一张 WK 签发的通行令牌（cross-token）进入，凭据永远只从 WK 来：

**方式 A（主入口，从 WK 后台一键进入）**

1. 用户正常登录 WK Admin 后台（账号密码只发生在 WK，postix 永远不见密码）；
2. 点击后台工具区新增的「社媒工作台」按钮；
3. WK 前端调同源接口 `POST /api/admin/v1/auth/cross-token`（浏览器自动带 `wk_admin_session` cookie），得到 `{ token, expiresAt }`；
4. WK 前端 `window.open('https://<postix域名>/#token=<JWT>')`；
5. postix SPA 启动时读取 URL fragment（`#` 后内容不会发送到服务器、不进服务器日志），存入 localStorage，此后所有 `/api/v1` 请求带 `Authorization: Bearer <JWT>`。

**方式 B（备选，防浏览器拦截弹窗）**：WK 后台提供「复制社媒工作台令牌」按钮；用户直接访问 postix 域名，在引导页粘贴 token 进入。

**边界行为**

| 场景                            | 行为                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 直接访问 postix 域名、无 token  | 显示引导页（说明 + 粘贴入口），**绝不出现账号密码表单**                                                         |
| token 过期（12h）               | API 返回 401，SPA 弹窗「令牌已过期，请从 WK 后台重新进入」+ 跳转按钮                                            |
| 用户在 WK 退出登录 / 会话被撤销 | 已签发 JWT 在剩余有效期内仍可用（无状态 JWT 固有权衡），由 12h 上限兜底；不可接受则升级 M2 自动续期或加回源校验 |
| WK 侧权限变更                   | JWT 中的 perms 快照滞后于变更，同上                                                                             |

**为什么不做独立登录页**：自建账号密码登录 = 复刻一套用户体系（违背对接 WK 的初衷），且密码流经第二个系统。此方案下 postix 是纯"凭据消费者"，手里只有一把验签公钥，没有任何可泄露的凭据。

### 3.3 WK 侧改动清单（需要在 apex_workers_develop 完成，走正常 migration/部署流程）

| 改动      | 内容                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 新端点    | `POST /api/admin/v1/auth/cross-token`：cookie 会话鉴权 → 查 session（复用 `loadSession`）→ 用私钥签 JWT → 返回。可选 body `{ industries?: string[] }` 过滤签发范围 |
| 新权限码  | `social:view` / `social:post` / `social:integration:manage`（migration 插入 `auth_permissions` 并挂到相应角色）                                                    |
| 新 Secret | `CROSS_TOKEN_PRIVATE_KEY`（Ed25519 PKCS#8 PEM）                                                                                                                    |
| 签名库    | jose（或 WebCrypto Ed25519 原生实现）                                                                                                                              |
| Admin SPA | 工具区加"社媒工作台"入口按钮（调 cross-token → open 新窗口）                                                                                                       |

### 3.4 JWT payload 契约（packages/shared 中定义）

```jsonc
{
	"iss": "apex-wk",
	"aud": "postix",
	"sub": "<wk_user_id>",
	"name": "显示名",
	"roles": ["admin"],
	"perms": ["social:view", "social:post", "social:integration:manage"],
	"scopes": [
		{ "t": "INDUSTRY", "i": "<industry_id>", "n": "<行业名，签发端查 plat_industries 填充，仅展示用>" },
		{ "t": "INDUSTRY", "i": "<industry_id>", "n": "<行业名>" },
		// GLOBAL 账号: { "t": "GLOBAL" }
	],
	"iat": 0,
	"exp": 0, // 默认 12h（与 WK 会话 TTL 对齐）
}
```

### 3.5 会话续期策略（分两档）

- **M1（简化档）**：JWT 有效期 12h。过期后提示"请从 WK 后台重新进入"。postix 无登录页凭据，凭据只来自 WK，符合"凭据只在 WK"的安全边界。
- **M2（自动续期档，可选）**：WK 签发时附带 refresh JWT（7d，一次性），postix Worker 到期前回 WK `POST /api/admin/v1/auth/cross-token/refresh` 换新。需 WK 加第二个端点 + refresh 撤销表。**默认不实现**，视使用体验再决定。

### 3.6 密钥与轮换

- WK 持私钥；postix 每部署只配公钥 `CROSS_TOKEN_PUBLIC_KEY`（Ed25519 SPKI，**PEM 或裸 base64 均可**，验签端自动归一），私钥永不出 WK。密钥对用 postix `scripts/postix-generate-cross-token-keys.mjs` 生成；`.dev.vars` 等单行配置场景建议裸 base64 / `\n` 转义（dotenv 不支持多行值）。
- 轮换：WK 配置 `CROSS_TOKEN_PUBLIC_KEYS`（数组，新旧并存）过渡期双验签，全部换完后删旧。M1 先单公钥，轮换策略写入文档即可。

---

## 4. 多行业多用户模型

完全镜像 WK（源码 `apps/worker/src/auth/session-service.ts`）：

### 4.1 概念映射

| WK 概念                                          | postix 对应       | 说明                            |
| ------------------------------------------------ | ----------------- | ------------------------------- |
| 行业 industry                                    | 租户单位          | 所有业务表带 `industry_id`      |
| `scopes[]`（GLOBAL / INDUSTRY×N）                | JWT `scopes` 字段 | 一个用户可属多行业              |
| GLOBAL 账号                                      | 平台级视图        | 可跨行业聚合查看                |
| `permissions[]`                                  | JWT `perms`       | postix 只消费 `social:*` 权限码 |
| `resolveIndustryScope()` / `canAccessIndustry()` | 原样移植为纯函数  | postix `auth/industry-scope.ts` |

### 4.2 请求协议

- 前端 header 带 `X-Industry-Id`（当前操作行业），多行业账号必带，单行业账号可省（服务端自动解析唯一授权行业）。
- 服务端流程：验 JWT → `resolveIndustryScope(scopes, header值)` → 得到本次 `industryId`（或 null=平台级）→ 注入 SQL 条件。**绝不信任前端传参作为授权依据**（与 WK 同一约定）。
- GLOBAL 不带 header = 平台级查询（跨行业聚合），与 WK 语义一致。

### 4.3 用户协作语义

- 行业内数据共享：同行业所有授权用户可见可编辑本行业的集成/帖子/媒体（团队协作模型）。
- 所有记录带 `created_by`（wk_user_id）做审计；不按人隔离。
- 权限码语义：
  - `social:view`：查看帖子/队列/媒体
  - `social:post`：创建/编辑/取消/重发帖子
  - `social:integration:manage`：绑定/解绑平台账号、管理媒体上传

---

## 5. 数据库设计（D1）

约定沿用 APEX：表前缀 `px_`；`?` 占位；软删除 `deleted_at`；时间存 UTC ISO 文本；业务 SQL 必须带 `industry_id` 隔离条件。

### 5.1 px_integrations（平台账号绑定）

```sql
CREATE TABLE px_integrations (
  id                      TEXT PRIMARY KEY,
  industry_id             TEXT NOT NULL,
  platform                TEXT NOT NULL,            -- x / linkedin / reddit / ...
  platform_account_id     TEXT NOT NULL,
  platform_account_name   TEXT,
  platform_account_avatar TEXT,
  access_token_enc        TEXT,                     -- AES-GCM 密文 base64(iv||ct)
  refresh_token_enc       TEXT,
  token_expires_at        TEXT,                     -- UTC ISO
  scopes_granted          TEXT,                     -- json array
  status                  TEXT NOT NULL DEFAULT 'active',
                          -- active / expired / revoked / error
  error_message           TEXT,
  created_by              TEXT NOT NULL,            -- wk_user_id
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  deleted_at              TEXT,
  UNIQUE (industry_id, platform, platform_account_id)
);
CREATE INDEX idx_integrations_industry ON px_integrations (industry_id, deleted_at);
```

### 5.2 px_posts（帖子主体）

```sql
CREATE TABLE px_posts (
  id            TEXT PRIMARY KEY,
  industry_id   TEXT NOT NULL,
  created_by    TEXT NOT NULL,
  content       TEXT NOT NULL,                -- 基础文案
  publish_at    TEXT,                         -- UTC ISO；draft 时为 null
  status        TEXT NOT NULL DEFAULT 'draft',
                -- draft / scheduled / published / partial / failed / cancelled
                -- (scheduled→终态为聚合状态，由 targets 汇总回写)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX idx_posts_industry_time ON px_posts (industry_id, publish_at, deleted_at);
```

### 5.3 px_post_targets（发布队列，每平台一行）★ 核心

```sql
CREATE TABLE px_post_targets (
  id                  TEXT PRIMARY KEY,
  post_id             TEXT NOT NULL,
  integration_id      TEXT NOT NULL,
  industry_id         TEXT NOT NULL,          -- 冗余列，供 cron 全局扫描隔离
  platform            TEXT NOT NULL,
  content_override    TEXT,                   -- 按平台独立文案（M2）
  media_ids           TEXT NOT NULL DEFAULT '[]',  -- json array of px_media.id
  status              TEXT NOT NULL DEFAULT 'pending',
                      -- pending / publishing / published / failed / cancelled
  attempt_count       INTEGER NOT NULL DEFAULT 0,
  max_attempts        INTEGER NOT NULL DEFAULT 5,
  next_attempt_at     TEXT,                   -- UTC ISO；pending 时即"应发时间"
  last_error_code     TEXT,                   -- RETRYABLE / AUTH / PERMANENT / TIMEOUT / ...
  last_error_message  TEXT,
  needs_review        INTEGER NOT NULL DEFAULT 0,   -- 超时类失败，人工确认后才可重发
  claimed_at          TEXT,                   -- 抢占时间（回收判据）
  claimed_by          TEXT,                   -- cron tickId
  published_at        TEXT,
  published_url       TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX idx_targets_queue ON px_post_targets (status, next_attempt_at);
CREATE INDEX idx_targets_post   ON px_post_targets (post_id);
CREATE INDEX idx_targets_ind    ON px_post_targets (industry_id, status);
```

### 5.4 px_media（媒体）

```sql
CREATE TABLE px_media (
  id           TEXT PRIMARY KEY,
  industry_id  TEXT NOT NULL,
  uploaded_by  TEXT NOT NULL,
  r2_key       TEXT NOT NULL,       -- {industry_id}/{media_id}/{filename}
  filename     TEXT NOT NULL,
  mime_type    TEXT NOT NULL,
  size_bytes   INTEGER NOT NULL,
  width        INTEGER,
  height       INTEGER,
  status       TEXT NOT NULL DEFAULT 'ready',   -- pending(直传中) / ready / error
  created_at   TEXT NOT NULL,
  deleted_at   TEXT
);
CREATE INDEX idx_media_industry ON px_media (industry_id, deleted_at);
```

### 5.5 px_post_media_refs（媒体引用，存储治理的基础）

`px_post_targets.media_ids` 是 JSON 数组，无法索引查询"哪些帖子在用这个媒体"。因此发布/编辑帖子时**同步维护**引用表，引用检查走索引：

```sql
CREATE TABLE px_post_media_refs (
  id          TEXT PRIMARY KEY,
  media_id    TEXT NOT NULL,
  post_id     TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  industry_id TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE (target_id, media_id)
);
CREATE INDEX idx_refs_media   ON px_post_media_refs (media_id);
CREATE INDEX idx_refs_industry ON px_post_media_refs (industry_id);
```

维护时机：创建/编辑帖子（每次编辑 = 重算该 post 全部 refs，先删后插，D1 batch 事务）；删除帖子 = 删 refs。refs 只反映**未完成发布的任务**所需的媒体——target 进入终态（published/cancelled/failed 放弃）后该行照常保留，仅"阻断删除"判定只看未终态的 target。

### 5.6 px_audit_logs（审计，对齐 WK sys_audit_logs 风格）

```sql
CREATE TABLE px_audit_logs (
  id          TEXT PRIMARY KEY,
  industry_id TEXT,
  user_id     TEXT,
  action      TEXT NOT NULL,        -- post.create / post.retry / integration.bind / ...
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  before_json TEXT,
  after_json  TEXT,
  ip_hash     TEXT,
  user_agent  TEXT,
  trace_id    TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_audit_industry_time ON px_audit_logs (industry_id, created_at);
```

### 5.7 不建表的数据

| 数据                          | 存放                                 |
| ----------------------------- | ------------------------------------ |
| OAuth 授权 state（CSRF 防护） | KV `oauth:state:{state}` TTL 10 分钟 |
| cron tick 软锁                | 不做。行级抢占已保证正确性（§6）     |
| 平台 OAuth 凭证               | Workers Secrets（非 D1）             |

---

## 6. 发布队列与调度设计

### 6.1 触发机制

Workers Cron Trigger：`crons: ["* * * * *"]`（每分钟一次，免费计划可用）。职责只有一个：**扫表并处理到期的 target 行**。

### 6.2 状态机

```
pending ──(cron 原子抢占)──> publishing ──成功──> published
   │  ▲                        │
   │  │(退避自动重试)           ├──失败-可重试(429/5xx)──> pending (attempt+1, 退避)
   │  │(人工重发)               ├──失败-凭证(AUTH)──自动refresh一次──成功→继续 / 失败→failed
   │  └────────────────────────┤
   │                           ├──失败-超时(TIMEOUT)──> failed + needs_review=1
   │                           └──失败-永久(4xx)──> failed
   └──(用户取消)──> cancelled        [publishing 超5min未终态 → 回收为 pending]
```

- 退避序列：1m → 5m → 30m → 2h → 放弃（`max_attempts=5`）。
- `needs_review=1` 的行**不参与自动重试**，仅允许人工点"重发"（防平台重复发送——发帖无幂等键，超时可能已发出）。

### 6.3 cron 算法（每次 tick）

```text
scheduled(event):
  tickId = uuid()
  1. 回收卡死:  UPDATE px_post_targets SET status='pending',
                last_error_code='STALE_CLAIM'
                WHERE status='publishing' AND claimed_at < now-5min
  2. 公平取件:  按 industry 分组，每组取 next_attempt_at 最早、
                status='pending' AND needs_review=0 的行，每组上限 N/行业数，
                总上限 PX_CRON_BATCH_SIZE(默认10)
  3. 逐行处理:
     a. 原子抢占: UPDATE ... SET status='publishing', claimed_at=?, claimed_by=tickId
                  WHERE id=? AND status='pending'
                  -- changes===1 才继续；=0 说明被并发 tick 抢走，跳过
     b. 发布前: 检查 token_expires_at，临期(<5min)先 refresh 并落库
     c. provider.publish(...)  // 纯 HTTP，IO 等待不占 CPU
     d. 按结果分类更新 target 行；全部 target 到终态后回写 post 聚合状态
     e. 写审计
  4. 孤儿媒体检查（仅整点 tick）：status='pending' 且超 24h 的上传 → 标记 error（§8.6）
```

- 免费计划 cron CPU 10ms：发布是 IO 等待为主，但为保险每 tick 上限 10 行、可配置。
- D1 免费额度（500 万行读/天）：1440 次 tick × 少量索引读，余量充足。
- 时区：全部 UTC 存储；前端按用户本地时区展示/录入。

---

## 7. 平台接入层（Provider）

### 7.1 接口抽象

```ts
interface SocialProvider {
	platform: PlatformId;

	// ---- OAuth（授权码 + PKCE，按平台需要）----
	buildAuthorizeUrl(ctx: { state: string; redirectUri: string }): {
		url: string;
		codeVerifier?: string;
	};
	exchangeCode(ctx: { code: string; verifier?: string; redirectUri: string }): Promise<TokenSet>;
	refreshAccessToken(tokens: DecryptedTokens): Promise<TokenSet>;

	// ---- 账号 ----
	fetchAccountInfo(tokens: DecryptedTokens): Promise<{
		accountId: string;
		name: string;
		avatarUrl?: string;
	}>;

	// ---- 发布 ----
	publish(ctx: {
		tokens: DecryptedTokens;
		content: string;
		contentOverride?: string;
		mediaUrls: string[]; // 公网可达 URL（R2 公开域）
		targetRow: PostTargetRow;
	}): Promise<{ platformPostId: string; url: string }>;

	classifyError(err: unknown): 'RETRYABLE' | 'AUTH' | 'PERMANENT' | 'TIMEOUT';

	limits: { maxChars: number; maxMedia: number; mediaTypes: ('image' | 'video')[] };
}
```

实现要求：一律 `fetch` 直调平台 API；不引平台 SDK（`googleapis`/`node-telegram-bot-api` 这类 Node 依赖库不可用）；每个平台一个文件 + 一个 `*.spec.ts`（重点测 `classifyError` 与请求体构造）。

### 7.2 首批平台（M2~M3）

| 平台         | API 方式                             | 备注                           |
| ------------ | ------------------------------------ | ------------------------------ |
| X（Twitter） | OAuth 2.0 PKCE + v2 POST /2/tweets   | 280 字符；图片最多 4 张        |
| LinkedIn     | OAuth 2.0 + UGC Posts（/rest/posts） | 3000 字符                      |
| Reddit       | OAuth 2.0 + POST /api/submit         | 需要 subreddit；link/self 两种 |

M4+ 候选：Facebook Page、Instagram（需 Business 账号）、Mastodon、Bluesky、Telegram（Bot API 纯 HTTP，实现最简单）。

### 7.3 平台凭证管理

每平台一组 Secret（如 `X_CLIENT_ID` / `X_CLIENT_SECRET`），按环境 wrangler secret put；未配置的平台在 `/api/v1/platforms` 返回 `enabled: false`，前端隐藏入口。

---

## 8. 媒体库设计

媒体库不只是"上传+列表"，必须内置**存储治理**能力：R2 免费额度 10GB、付费也按容量计费，媒体无限增长会把 bucket 撑满。因此设计四个治理能力：用量统计、引用追踪、安全删除、批量清理。

### 8.1 上传（Worker 代理直存 R2 —— M4 实现口径）

> 落地修正：Workers 的 R2 binding **不提供预签名 URL**，初版的"预签名直传"不可行。实际实现为两步代理上传（免费计划请求体上限 100MB 内，v1 限制 50MB 足够）：

```
SPA → POST /api/v1/media/upload-init { filename, mimeType, sizeBytes }
    ← { mediaId, uploadUrl }        # 登记 pending 行（配额预检），返回代理上传端点
SPA → PUT /api/v1/media/:id/upload  （原始字节 + Bearer；Worker arrayBuffer → R2 put）
    ← status='ready'（失败保持 pending，cron 24h 后标 error 回收——无需单独 confirm 步骤）
```

v1 限制单文件 ≤ 50MB、仅 image/* 与 video/*、每目标附件数按平台限制（X 4 / LinkedIn 5 / Reddit 20）。行业级配额（可选 var `PX_MEDIA_QUOTA_MB`，缺省不限）：超配额拒绝上传并提示清理。

### 8.2 存储与公网 URL

- R2 对象 key：`{industry_id}/{media_id}/{filename}`（行业前缀隔离）。
- 生产：R2 绑定公开自定义域（如 `media-px.example.com`）直出，不占 Worker 请求；**此 URL 必须公网可达**——Instagram/TikTok 等平台发布时要求公网媒体 URL。
- 本地开发：Worker 提供 `GET /media/:industryId/:mediaId/:filename` 读取路由。

### 8.3 存储用量统计

不依赖 Cloudflare 账户 API（需要额外凭证），直接从 `px_media` 聚合：

```sql
-- 按行业
SELECT industry_id,
       COUNT(*) AS file_count,
       SUM(size_bytes) AS total_bytes
FROM px_media
WHERE deleted_at IS NULL AND status = 'ready'
GROUP BY industry_id;
```

- API：`GET /api/v1/media/stats?industryId=` → `{ fileCount, totalBytes, quotaBytes? }`。
- 前端：媒体库页顶部常驻用量卡（"已用 2.3GB / 500 文件"，配了配额则显示进度条）；>80% 黄色、>95% 红色提醒，引导去清理。
- 注意：统计与 R2 实际占用可能因"直传后未 confirm"产生少量偏差（孤儿对象，见 8.6），属可接受误差。

### 8.4 引用追踪与安全删除

删除前必须回答"这个文件还有没有帖子要用"：

| 引用来源（查 `px_post_media_refs` join `px_post_targets`）                    | 删除策略                                                                                    |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 被 status ∈ {pending, publishing} 的 target 引用（即将发布/正在发布）         | **禁止删除**，返回引用明细（哪篇帖子、哪个平台、计划发布时间），前端提示先取消或移除该附件  |
| 被 draft / scheduled 帖子的 target 引用（draft 未产生 target 时看 refs 归属） | 提示"该媒体被草稿《标题》使用，删除后草稿将失去此附件"，二次确认后允许：refs 同步删除       |
| 仅被终态 target（published/cancelled/failed）引用或无引用                     | 允许直接删除。已发布帖子不受影响——发布时媒体已上传到各平台自己的服务器，帖子上的图不依赖 R2 |

**删除语义**（立即释放 R2 空间 + 保留追溯）：

1. 立即删除 R2 对象（`MEDIA.delete(key)`）——这是"R2 满了要清理"的核心诉求，空间即刻释放；
2. D1 行**不物理删除**：`status='deleted'`，保留元数据（filename/size/删除人/删除时间）供审计与"误删恢复提示"（恢复 = 无法恢复文件，仅记录）；
3. 相关 `px_post_media_refs` 同步删除；
4. 写审计 `media.delete`（before_json 记录 size_bytes，便于追查空间去向）。

前端删除一律二次确认，展示"将释放 X MB"。

### 8.5 批量清理工具（媒体库页内置）

面向"R2 快满了，一键回收空间"的操作路径：

- **未引用筛选**：列表页筛选条件 `usage=unused`——SQL 语义为"在 refs 中无任何记录，或仅被终态 target 引用"（LEFT JOIN + NOT EXISTS 实现，走 `idx_refs_media` 索引）。
- **按时间筛选**：上传时间区间（如"清理 90 天前的未引用媒体"）。
- **批量选择删除**：勾选 → 合计将释放的体积 → 二次确认 → 循环调用删除（逐个 R2 delete + 更新行，单次请求上限 50 个文件，防 Worker 子请求超限）。
- **一键清理未引用**：`POST /api/v1/media/cleanup` { olderThanDays? } → 先返回预估（数量+体积）→ 带 `confirm: true` 再执行。GLOBAL 账号可跨行业执行（按行业分组汇总）。

### 8.6 孤儿媒体回收（cron 顺带）

上传流程中断（直传完成但没调 confirm）会留下"Worker 不知道的" R2 对象。处理：

- cron 每次顺带执行（低频，每小时取整点 tick 做）：`status='pending'` 且 `created_at < now-24h` 的行 → 标记 `status='error'`（不删 R2 对象，因为无 key 之外的确认依据的孤儿对象可按 key 规则删除：`{industry}/{mediaId}/` 前缀 HEAD 不存在才删——v1 简化为仅标记，人工清理）。
- 该机制保证 8.3 的统计数字长期收敛，不会因失败上传虚增。

---

## 9. API 设计

### 9.1 通用约定（对齐 WK）

- 信封：`{ ok: true, data, traceId }` / `{ ok: false, error: { code, message }, traceId }`
- 鉴权：除平台回调与健康检查外，全部要求 `Authorization: Bearer`；中间件链：`verifyJwt → resolveIndustry → requirePermission`
- 错误码风格：`UNAUTHORIZED / INDUSTRY_FORBIDDEN / PERMISSION_DENIED / VALIDATION_FAILED / NOT_FOUND / CONFLICT / PLATFORM_ERROR`

### 9.2 路由清单

```text
GET   /api/health                                  # 无鉴权：环境信息

GET   /api/v1/me                                   # 当前用户：scopes/perms/可切换行业
GET   /api/v1/platforms                            # 平台清单与启用状态

# ---- 集成 ----
GET   /api/v1/integrations?industryId=
POST  /api/v1/integrations/:platform/authorize     # ← { authorizeUrl }；state 存 KV
GET   /api/v1/integrations/callback/:platform      # 平台重定向回跳（无 Bearer，校验 state）
POST  /api/v1/integrations/:id/refresh             # 手动刷新 token
DELETE /api/v1/integrations/:id                    # 解绑（软删）

# ---- 帖子 ----
GET   /api/v1/posts?industryId=&status=&from=&to=&page=
POST  /api/v1/posts                                # { content, publishAt?, targets[{integrationId, contentOverride?}] }
GET   /api/v1/posts/:id                            # 含 targets 状态
PUT   /api/v1/posts/:id                            # 仅 draft / scheduled 且未进入 publishing
POST  /api/v1/posts/:id/cancel                     # scheduled → cancelled（含未发布的 targets）
POST  /api/v1/posts/:id/retry                      # failed/needs_review targets 重置为 pending(now)
DELETE /api/v1/posts/:id                           # 仅 draft/终态；软删

# ---- 媒体 ----
POST  /api/v1/media/upload-url
POST  /api/v1/media/:id/confirm
GET   /api/v1/media?industryId=&usage=all|unused&uploadedBefore=&page=
GET   /api/v1/media/stats?industryId=              # { fileCount, totalBytes, quotaBytes? }
POST  /api/v1/media/batch-delete                   # { ids[] } ≤50；服务端逐个做引用检查，被引用的返回拒绝明细
POST  /api/v1/media/cleanup                        # { olderThanDays?, confirm? } 不带 confirm 返回预估，带则执行
DELETE /api/v1/media/:id                           # 单删（引用检查见 §8.4）

GET   /media/:industryId/:mediaId/:filename        # 本地开发媒体读取（生产走 R2 公开域）
```

路由文件风格：`routes/admin-integrations.ts` / `admin-posts.ts` / `admin-media.ts`——只做 Zod 校验与分发，业务与 SQL 全在 `domain/`（与 WK 相同的分层纪律）。

---

## 10. 前端设计（Admin SPA）

Vue 3 + Element Plus + Pinia + Vue Router；构建产物输出到 `apps/worker/public/admin`，由 Worker Assets 托管（同 WK 模式，应用内零 CORS）。

### 10.1 页面清单

| 页面               | 内容                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 入口加载           | 读 `#token=` fragment 存 localStorage；无效则显示"请从 WK 后台进入"引导页                                                                                                |
| 顶部栏             | 行业切换器（多行业账号）、用户名、回到 WK 后台链接                                                                                                                       |
| 集成管理           | 平台卡片：已绑账号（头像/名称/token 状态与到期时间）、绑定/解绑/手动刷新                                                                                                 |
| 发布编辑器         | 文案输入（实时字数对照所选平台的 maxChars 徽标）、按平台 tab 的独立文案（M2）、媒体选择器、定时时间（本地时区选择，存 UTC）、立即发布/定时                               |
| 队列/日历          | 列表视图（默认）：按状态筛选；周历视图：按 publish_at 分格；状态徽标                                                                                                     |
| 帖子详情           | 各 target 平台状态行：attempt/next_attempt_at/last_error/published_url；**重发按钮**（failed 与 needs_review）；取消按钮                                                 |
| 媒体库             | **存储用量卡**（常驻顶部：文件数/体积/配额进度条，>80% 黄色 >95% 红色）+ 网格 + 筛选（未引用/时间）+ 上传（直传进度）+ 批量勾选删除（显示"将释放 X MB"）+ 一键清理未引用 |
| 平台总览（GLOBAL） | 跨行业待发/失败统计卡（M5，后置）                                                                                                                                        |

### 10.2 交互要点

- needs_review 的失败行在 UI 上必须显式提示"平台响应超时，可能已发出，请人工核对后再重发"。
- 定时时间不允许选过去时间（除非立即发布）。
- token 临期（<24h）的集成卡片显示黄色提醒 + "手动刷新"。

---

## 11. 部署拓扑与配置

### 11.1 两种拓扑

| 拓扑       | 说明                     | 隔离方式                                                                                          |
| ---------- | ------------------------ | ------------------------------------------------------------------------------------------------- |
| 集中部署   | 一套 postix 服务所有行业 | D1 `industry_id` 数据隔离；R2 key 前缀 `{industryId}/`                                            |
| 分行业部署 | 每行业一套，可跨 CF 账号 | 部署配置 `ALLOWED_INDUSTRIES` 限定本部署服务哪些行业 + JWT scopes 双重校验；每部署独立 D1/R2/域名 |

代码保持 industry-agnostic，两种拓扑只差 wrangler 配置。

### 11.2 绑定与配置清单

| 类型    | 名称                              | 说明                                    |
| ------- | --------------------------------- | --------------------------------------- |
| binding | `DB`                              | D1                                      |
| binding | `MEDIA`                           | R2                                      |
| binding | `CACHE`                           | KV（OAuth state 等）                    |
| assets  | `ASSETS`                          | SPA 静态产物，`run_worker_first: true`  |
| var     | `POSTIX_PUBLIC_URL`               | 本部署公网地址（OAuth 回回调拼装）      |
| var     | `ALLOWED_INDUSTRIES`              | 可选，逗号分隔；缺省=不限定（集中部署） |
| var     | `PX_CRON_BATCH_SIZE`              | 默认 10                                 |
| secret  | `CROSS_TOKEN_PUBLIC_KEY`          | WK Ed25519 公钥（base64 SPKI）          |
| secret  | `ENCRYPTION_KEY`                  | 32 字节 base64，AES-GCM 加密平台 token  |
| secret  | `X_CLIENT_ID` / `X_CLIENT_SECRET` | 按平台逐组增加                          |
| cron    | `* * * * *`                       | 每分钟                                  |

环境配置文件：`wrangler.jsonc`(local) / `wrangler-staging.jsonc` / `wrangler-production.jsonc`（同 WK 模式；先迁移 D1 再部署代码）。

### 11.3 每次新部署（跨账号） checklist

1. 创建 D1 + 执行 migrations；创建 R2 bucket 并绑公开自定义域
2. `wrangler secret put` 公钥与加密钥
3. wrangler 配置 `ALLOWED_INDUSTRIES`、`POSTIX_PUBLIC_URL`
4. **各平台开发者后台登记 redirect_uri**：`{POSTIX_PUBLIC_URL}/api/v1/integrations/callback/{platform}`（换域名必做，工作量在平台方）
5. WK 侧确认该部署对接的公钥已配置（集中式 WK 只有一对密钥则无需）

---

## 12. 安全设计

| 项              | 设计                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------- |
| 跨服务鉴权      | Ed25519 JWT 本地验签；公钥/私钥分离；aud/iss 校验                                            |
| 行业越权        | `resolveIndustryScope` 服务端强制；SQL 注入 industry 条件；不信任前端传参                    |
| 平台 token 存储 | AES-GCM 加密落库；密钥在 Workers Secret；内存解密即用即弃                                    |
| OAuth CSRF      | state 随机 32 字节存 KV（10min TTL）+ 一次性消费；PKCE（X 等）                               |
| 回调端点        | 无 Bearer 但仅做 code 交换，全部输入校验；state 绑定 industry/user                           |
| 请求限流        | M1 简单实现：KV 计数器按用户+路由组限流（发布类 10 次/分钟）；不用付费 rate-limiting binding |
| 审计            | 全部写操作入 `px_audit_logs`（含 industry/user/traceId）                                     |
| 日志            | 不打印 token、密文；traceId 贯穿                                                             |
| Secret 管理     | 只进 wrangler secret / `.dev.vars`，绝不进 Git/文档/vars                                     |

---

## 13. 里程碑规划

| 里程碑             | 内容                                                                                                                                                      | 预估     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| M0 工程骨架        | monorepo + wrangler + typecheck/lint + health 路由 + CLAUDE.md + 空 SPA                                                                                   | 0.5~1 天 |
| M1 鉴权闭环        | WK cross-token 端点 + 权限码 migration + postix 验签/scopes 中间件 + /me + SPA 入口 + 行业切换                                                            | 2~3 天   |
| M2 单平台闭环（X） | provider 框架 + X 绑定/发布 + cron 调度器 + 状态机 + 重试/重发 + 帖子 CRUD                                                                                | 3~5 天   |
| M3 多平台          | LinkedIn、Reddit + 按平台文案 override + 字数/限制前端提示                                                                                                | 3~4 天   |
| M4 媒体库          | 直传 R2 + 确认/列表 + **存储治理全套**：用量统计、引用表、安全删除（引用阻断）、批量删除、一键清理、孤儿回收 + 带图发布（X/LinkedIn/Reddit 媒体上传差异） | 3~4 天   |
| M5 加固            | 日历视图 + 审计查询 + 限流 + 错误页 + 部署文档 + 进度文档                                                                                                 | 2~3 天   |

每个里程碑完成即更新 `docs/03-development-plan-and-progress.md`（进度事实来源）。骨架搭建规格见 [02-skeleton-plan.md](./02-skeleton-plan.md)。发布节奏遵循 APEX 约定：小改动定向验证，发布前跑全量门禁。

---

## 14. 风险与待确认决策

### 14.1 待确认（阻塞开工的决策，请逐项回复）

| #   | 决策点                                                                         | 建议               | 你的选择 |
| --- | ------------------------------------------------------------------------------ | ------------------ | -------- |
| D1  | 前端栈 Vue3+Element Plus（与 WK Admin 同栈）                                   | 推荐               | ☐        |
| D2  | 首批平台 X + LinkedIn + Reddit                                                 | 推荐               | ☐        |
| D3  | JWT 有效期 12h + 过期回 WK 后台重新进入（M1 无自动续期）                       | 推荐               | ☐        |
| D4  | 按平台独立文案（content_override）放 M2                                        | 推荐               | ☐        |
| D5  | 超时类失败不自动重试，仅人工确认后重发                                         | 推荐（防重复发送） | ☐        |
| D6  | 项目名 postix 的商标风险接受（内部代号，开源/商用前再议名）                    | 提示               | ☐        |
| D7  | WK 侧改动（1 端点 + 权限码 migration + Admin 入口按钮）可以在 develop 分支排期 | 需要你确认         | ☐        |
| D8  | 分行业部署的 `ALLOWED_INDUSTRIES` 机制先实现但默认不用                         | 推荐               | ☐        |

### 14.2 已识别风险

| 风险                                    | 缓解                                                         |
| --------------------------------------- | ------------------------------------------------------------ |
| 免费计划 cron CPU 10ms                  | 批量上限 10/tick；IO 等待不占 CPU；超限转 staging/付费       |
| 平台无幂等键，超时重发可能重复          | needs_review 人工确认机制（D5）                              |
| 各平台 API 政策多变（审核、配额、条款） | provider 单文件隔离；X/LinkedIn 应用审核周期要提前申请       |
| WK cross-token 私钥泄露影响面           | 私钥仅在 WK Secrets；postix 只有公钥；可随时换钥作废全部令牌 |
| D1 单写者瓶颈                           | 本场景每分钟 <10 次写，余量大                                |
| AGPL 传染                               | 不复制 Postiz 代码（§1.3）                                   |

---

## 附：术语

- **WK**：apex_workers_develop，APEX 的 Cloudflare Workers 主工程（本项目的上游鉴权来源）
- **cross-token**：WK 签发给 postix 的 Ed25519 跨服务 JWT
- **target**：`px_post_targets` 行，一次"某帖发到某平台账号"的发布任务
- **provider**：单个社媒平台的接入实现（OAuth + 发布 + 错误分类）
