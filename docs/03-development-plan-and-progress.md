# postix 开发计划与进度

> 进度事实来源，每次开发完成后更新。总体设计见 [01-design.md](./01-design.md)。

## 里程碑总览

| 里程碑             | 内容                                                                                     | 状态                  |
| ------------------ | ---------------------------------------------------------------------------------------- | --------------------- |
| M0 工程骨架        | monorepo + wrangler 三环境 + health 路由 + cron 空实现 + 空 SPA + 验证管道               | ✅ 完成（2026-11-28） |
| M1 鉴权闭环        | WK cross-token 端点 + 权限码种子 + postix 验签/scopes 中间件 + /me + SPA 入口 + 行业切换 | ✅ 完成（2026-11-29） |
| M2 单平台闭环（X） | provider 框架 + D1 业务表 migration + X 绑定/发布 + cron 调度器 + 重试/重发 + 帖子 CRUD  | ✅ 完成（2026-11-29） |
| M3 多平台          | LinkedIn、Reddit + 按平台文案 override + 限制提示                                        | ✅ 完成（2026-11-29） |
| M4 媒体库          | 直传 R2 + 存储治理（用量/引用/批量清理）+ 带图发布                                       | ✅ 完成（2026-11-29） |
| M5 加固            | 日历视图 + 审计查询 + 限流 + 部署文档                                                    | ✅ 完成（2026-11-29） |

## 设计决策记录（对应 01-design.md §14.1）

- [x] D1 前端栈：Vue 3 + Element Plus + Pinia —— 2026-11-28 确认
- [x] D2 首批平台：X（M2）、LinkedIn + Reddit（M3）—— 2026-11-29 全部落地
- [x] D3 JWT 有效期 12h + 过期回 WK 重新进入，M1 不做自动续期 —— 2026-11-29 随 M1 落地确认
- [x] D4 按平台文案 override —— 2026-11-29 随 M3 落地（targets.contentOverride + options.subreddit，编辑器按平台卡片输入）
- [x] D5 超时失败不自动重试，人工确认后重发 —— 2026-11-29 随 M2 落地并实测验证（TIMEOUT → failed + needs_review）
- [ ] D6 项目名 postix 内部使用，开源/商用前再议名（提示项）
- [x] D7 WK 侧改动（cross-token 端点 + 权限码 + Admin 入口）—— 2026-11-29 完成，提交在 WK develop 分支
- [x] D8 ALLOWED_INDUSTRIES 机制实现但默认不用 —— 2026-11-29 随 M1 落地（industry-scope.ts 的 assertDeploymentAllowsIndustry）

## M1 完成记录（2026-11-29）

### postix 侧

- **端口变更**：本地 Worker 8787 → **8799**、Admin dev 5173 → **5174**（与 WK dev 冲突，两工程需同时联调）；`POSTIX_PUBLIC_URL` 同步更新
- worker：jose（Ed25519 验签）+ `auth/cross-token.ts`（验签 + payload 结构校验，兼容 PEM/裸 base64）+ `auth/industry-scope.ts`（移植 WK `canAccessIndustry`/`resolveIndustryScope` 纯函数 + `assertDeploymentAllowsIndustry` 部署级限制）+ `middleware/auth.ts`（traceId/verifyJwt/resolveIndustry/requirePermission）+ `routes/admin-me.ts`（GET /api/v1/me）
- shared：`IndustryScope` 增加可选行业名 `n`（WK 签发端查 `plat_industries` 填充，仅展示用）、`MeResponseData`、`SOCIAL_PERMISSIONS` 常量
- SPA：session store（JWT payload 解码 + 行业选择持久化 + 范围校正）、X-Industry-Id 注入、401 统一弹窗引导回 WK、行业切换器（GLOBAL 可切平台级）、粘贴令牌备用入口（`#token=` fragment 被拦截时）
- dev 工具：`scripts/postix-generate-cross-token-keys.mjs`（Ed25519 密钥对，私钥给 WK/公钥给 postix）、`scripts/postix-sign-dev-cross-token.mjs`（WK 不可用时本地签发联调令牌）。2026-11-29 起脚本统一加 `postix-` / `postix:` 前缀（多工程同一 IDEA 窗口防混淆）
- **修复**：`importSPKI` 第二参数误传 issuer 导致 workerd 验签失败（应为 'Ed25519'）；Hono `c.json` 需状态码字面量联合（`ApiErrorStatus`）

### WK 侧（apex_workers_develop，develop 分支提交）

- `POST /api/admin/v1/auth/cross-token` 端点（`auth/cross-token-service.ts`：Ed25519/EdDSA 签发 12h JWT；只下发 `social:*` 权限；scopes 带行业名）
- `seeds/0009_social_permissions.sql`：`social:view` / `social:post` / `social:integration:manage` 三权限码 + SUPER_ADMIN/INDUSTRY_ADMIN 全量、OPERATOR view+post 角色映射（幂等追加，不动 0008 基线）
- Admin SPA 用户菜单：「社媒工作台」（签发+新窗口跳转）与「复制工作台令牌」两项，按 `social:view` 权限显示
- `POSTIX_URL` var 四环境配置（local=8799，远程 TODO 回填）；`.dev.vars.example` 增加私钥条目说明
- WK Admin「本地账号」事实更正：登录账号 admin / 123456（0006 种子，bootstrap-admin.mjs 走 email 字段与登录 username 不符，本地勿用它建账号）

### 全链路验证（真实链路，非单测）

WK dev（8787，admin/123456 登录 SUPER_ADMIN）→ `cross-token` 签发 Ed25519 JWT（474 字符）→ postix dev（8799）验签通过：

- `/api/v1/me`：返回用户/权限（social:*）/GLOBAL 范围/平台级标记 ✓
- GLOBAL 无 X-Industry-Id → 平台级查询（200）✓
- 多行业无指定 → 403 `INDUSTRY_FORBIDDEN`（要求显式行业）✓
- 未授权行业 → 403 ✓；无/篡改令牌 → 401 ✓
- dev 脚本签发的令牌与 WK 真实签发令牌均验证通过（签名互通）

### 预存问题记录（与 postix 无关，WK develop 分支既有）

- `product-auto-translation-service.ts` 2 个 tsc 错误（cb39ddb 引入）；`CategoriesView.vue`/`DocumentsView.vue` vue-tsc 错误；9 文件 35 个 eslint 错误——均在 feature/develop 两分支同样存在

## 下一步（M2 前置）

1. 确认 D2（首批平台范围）与 D5（超时失败人工重发策略）
2. D1 migration：`px_integrations` / `px_posts` / `px_post_targets` / `px_media` / `px_post_media_refs` / `px_audit_logs` 建表（01-design §5）
3. provider 框架 + X OAuth（PKCE）绑定 + KV state + cron 发布状态机（01-design §6/§7）
4. staging 部署时回填 WK 各环境 `POSTIX_URL` 与平台 redirect URI（01-design §11.3）

## M2 完成记录（2026-11-29）

### 交付内容

- **migration 0001**（仓库根 `migrations/`，对齐 WK 布局）：`px_integrations` / `px_posts` / `px_post_targets` / `px_media` / `px_post_media_refs` / `px_audit_logs` 六表 + 索引
- **crypto**：AES-GCM 令牌加密（`encryption.ts`，密文 base64(iv‖ct)，密钥 ENCRYPTION_KEY）；PKCE S256 助手（`pkce.ts`）
- **provider 层**：抽象接口（`types.ts`，fetch 直调无 SDK）+ X 实现（`x.ts`：OAuth2 PKCE 授权/换 token/刷新/users.me/v2 发推，15s 超时，公共/机密客户端双兼容）+ 注册表（`registry.ts`）
- **domain**：`integration-service`（绑定发起/KV state 一次性防重放/回调换绑幂等 upsert/手动刷新/解绑）、`post-service`（CRUD + 聚合状态回写 + 行业隔离校验 + 目标集成归属校验 + 按平台最严格字数限制）、`audit-service`
- **routes**：`/api/v1/platforms`（凭证启用状态）、`/api/v1/integrations`（管理 + `callback/:platform` 回调**先于鉴权中间件注册**，靠 state 校验）、`/api/v1/posts`（CRUD/cancel/retry）
- **cron publisher 状态机**：卡死回收（publishing>5min）→ 行业公平取件（分组轮转）→ 原子抢占（changes===1 防双发）→ 临期 token 预刷新 → 发布 → 失败分类（RETRYABLE 退避 1m/5m/30m/2h×4 次、AUTH 刷新重试一次、TIMEOUT 转人工 needs_review、PERMANENT 直败）→ 聚合回写 + 审计（publish.success/publish.fail/publish.retry_scheduled）
- **SPA**：平台账号页（绑定/刷新/解绑/到期预警）、帖子列表（状态筛选分页）、编辑器（多目标选择/按平台字数/本地时区→UTC/立即发布）、详情页（target 状态/attempts/错误 tooltip/取消/重发/删除）、顶部导航
- env 新增 secrets：`X_CLIENT_ID` / `X_CLIENT_SECRET` / `ENCRYPTION_KEY`（.dev.vars.example 已更新说明）

### 端到端验证（本地真实链路，无真实 X 凭证）

配置假 X 凭证 + 假令牌集成（正确 AES-GCM 加密入库）后：

1. `GET /platforms` → x enabled=true ✓
2. 创建 publishAt=过去的帖子 → scheduled + target pending ✓
3. 手动触发 cron（`/cdn-cgi/local/scheduled`）→ 原子抢占 → 发布尝试（X API 网络超时）→ **TIMEOUT → failed + needs_review=1，不自动重试**（D5 策略实测）✓
4. 人工重发 → pending / attempt=0 / post scheduled ✓
5. 再触发 → 再次失败 + `publish.fail` 审计落库 ✓
6. 行业隔离：未授权行业 token 访问同帖 → 404 ✓
7. 审计齐全：post.create / post.retry / publish.fail ✓

> 本地直连 X API 超时是预期现象（无代理出口）；生产部署在 Cloudflare 网络可直连。真实 X 绑定联调需 X 开发者后台建 App 并登记回调 `{POSTIX_PUBLIC_URL}/api/v1/integrations/callback/x`。

### 已知边界（后续处理）

- 帖子内容中文在 git bash curl 下出现 mojibake（shell 编码问题，非应用 bug；SPA 正常提交无此问题）
- D4（按平台文案 override）顺延 M3——单平台场景无需求
- 媒体发布（M4）后 X provider 的 publish 将扩展 media_ids 参数

## M3 完成记录（2026-11-29）

### 交付内容

- **migration 0002**：`px_post_targets.options`（json，Reddit subreddit 等 by-platform 参数）
- **LinkedIn provider**：OAuth 2.0 授权码（无 PKCE）+ OpenID userinfo + `/rest/posts` 发布（LinkedIn-Version 202506 头、x-restli-id 取帖子 URN）；已知边界——消费级 App 令牌约 60 天且多数无 refresh_token，到期重新绑定
- **Reddit provider**：OAuth 2.0（Basic 认证 + duration=permanent 换 refresh_token）+ `/api/submit` 自发帖（标题=文案首行≤300 字符，正文=其余行）；**发帖必须指定版块**（创建时按目标校验，缺版块 400）
- **共享 HTTP 助手**（providers/http.ts）：fetchWithTimeout / classifyProviderError / describeError 三平台复用（x.ts 去重）
- **按平台独立文案（D4）**：`PostTargetInput.contentOverride`（空=用基础文案）；校验按"每目标有效文案 vs 该平台限制"；`px_post_targets.content_override` 落库；cron 发布取 override 优先
- **SPA 编辑器**：选中目标后逐目标卡片输入独立文案（各平台字数计数）+ Reddit 版块输入（必填校验）；详情页新增"独立文案/版块"列（override tooltip + r/版块展示）；编辑回填含 override/版块
- env secrets：`LINKEDIN_CLIENT_ID/SECRET`、`REDDIT_CLIENT_ID/SECRET`

### 端到端验证（本地真实链路）

migration 0002 + 三平台假集成（正确加密入库）后：

1. Reddit 缺版块创建 → 400 `Reddit 发布目标必须指定版块` ✓
2. 三平台创建（x 无 override / linkedin 带 override / reddit 带版块 test）→ targets 正确落库（override 与 subreddit 逐目标核对）✓
3. 触发 cron → 三平台三条错误路径：x/reddit 网络超时 → TIMEOUT → failed+needs_review；linkedin token 端点真实可达、假凭证被拒 401 → AUTH → 退避重排 pending（无 refresh token 的设计路径）✓
4. 聚合状态 scheduled（linkedin 未终态）✓；审计 publish.fail×2 + publish.retry_scheduled×1 ✓
5. /platforms 三平台 enabled 随凭证配置切换 ✓

### 已知边界（后续处理）

- LinkedIn 消费级 App 无 refresh_token：集成 60 天到期转 expired，手动重新绑定（UI 已有到期预警）
- 媒体发布（M4）：X v2 媒体上传（chunked）、LinkedIn assets 上传、Reddit kind=url 待实现
- X 的 OAuth 公共客户端路径（clientSecret 可空）保留但未实测——生产用机密客户端

## M4 完成记录（2026-11-29）

### 交付内容

- **上传（实现口径修正）**：Workers R2 binding 无预签名 URL，实现为两步代理——`POST /media/upload-init`（pending 行 + 配额预检 + 文件类型/大小校验：≤50MB、image|video）→ `PUT /media/:id/upload`（原始字节 → R2 put → ready）。失败保持 pending 由 cron 回收，无需 confirm 步骤（01-design §8.1 已同步修正）
- **媒体库管理**：列表（分页/usage=unused 筛选/引用状态标记）、`GET /media/stats`（用量聚合 + 可选配额进度）、单删/批量删（≤50 逐项安全检查）、`POST /media/cleanup` 一键清理未引用（先预估后 confirm 执行）
- **三级删除策略**：被 scheduled/publishing target 引用 → 409 阻断（附引用明细）；被草稿引用 → 放行（前端展示"草稿引用"标记提示）；无引用或仅终态引用 → 放行。删除 = R2 对象立即删除 + 行标 deleted（审计记释放字节数）+ refs 清理
- **引用追踪**：`px_post_media_refs` 由帖子创建/编辑维护（删旧插新）；删帖清 refs
- **编辑器媒体选择**：目标卡片内媒体多选（按平台数量上限 multiple-limit；回填）；详情页附件数列
- **带图发布**：publisher 把 target.media_ids 解析为公网 URL（`MEDIA_PUBLIC_URL` 缺省回落 `POSTIX_PUBLIC_URL`）传入 provider；X 实现 v2 media upload（multipart 简单上传，图片 ≤5MB，media.media_ids 挂推文）；LinkedIn 实现 assets registerUpload → PUT 字节 → posts.content.multimedia（图片 ≤10MB）；Reddit 暂忽略媒体（纯文本，边界记入文档）
- **媒体公开读取**：`GET /media/:industryId/:mediaId/:filename`（v1 外无鉴权——发布语义要求公网可达；本地 dev 用，生产走 R2 公开域）
- **cron 孤儿回收**：整点 tick 把 pending 超 24h 的上传标 error（§8.6）
- migration 0003（px_media.updated_at）；env：`MEDIA_PUBLIC_URL?`、`PX_MEDIA_QUOTA_MB?`

### 端到端验证（本地真实链路）

1. upload-init → PUT 70B PNG → ready ✓；公开读取 HTTP 200（image/png，70 bytes）✓；stats {fileCount:1, totalBytes:70} ✓
2. 创建带媒体引用的 scheduled 帖 → refs=1 落库 ✓
3. 删除被引用媒体 → **409 阻断 + 引用明细**（"帖子「M4 retry post…」(待发布)"）✓
4. 取消帖子（终态）→ 删除放行（freedBytes:70）✓ → R2 对象已删（读取 404）✓
5. cleanup 预估被引用媒体 → count=0 ✓
6. 带图发布：媒体 URL 正确组装进发布链路（走到 X uploadMedia 阶段后网络超时 → TIMEOUT → needs_review，本地无出口的预期行为）✓

### 过程修复

- **发现并修复引用策略失效 bug**：路由层 normalizeTargets 丢失 mediaIds（zod 解析后未透传），导致 media_ids 落库为 '[]'、refs 不插、删除策略形同虚设。修复后三级策略全部实测通过。此 bug 再次验证"每级都过真实链路冒烟"的必要性。

### 已知边界（M5 或后续）

- Reddit 媒体发布未实现（kind=image 需 gallery API，后续按需）
- 媒体列表 usage=unused 筛选为服务端过滤后的内存过滤（页内精确，跨页为近似值——配额场景可接受）
- 视频发布未实现（X 需 chunked upload，LinkedIn 需 video recipe；当前仅图片）

## M5 完成记录（2026-11-29）—— 全里程碑收官

### 交付内容

- **审计查询**：`GET /api/v1/audit`（action 筛选 + 分页；行业隔离——非 GLOBAL 只看本行业，GLOBAL 平台级看全部）+ SPA 审计页（操作标签着色、afterJson tooltip、traceId 展示、action 下拉筛选）
- **KV 限流**（§12 M1 口径）：写操作统一 30 次/分钟/用户 + 帖子创建 10 次/分钟/用户（KV 计数固定窗口，非原子允许少量超限——滥用防护够用）；错误码 `RATE_LIMITED` 429
- **日历视图**：帖子页列表/日历切换——el-calendar 按 publish_at（草稿按 createdAt）本地日期分格，状态色点 + 内容片段，点击进详情；图例
- **404 页**：路由 `:pathMatch(.*)*` 兜底
- **部署文档** `docs/04-deployment.md`：资源创建/Secrets/WK 对接四步/平台回调登记表/部署与验证清单/升级流程/分行业部署/常见问题
- shared：`AuditLogItemData` / `AuditListResultData`

### 端到端验证（本地真实链路）

1. 审计查询：19 条 M0~M4 全轨迹记录返回 ✓；action=post.create 筛选正确 ✓
2. 限流：连续 11 次创建帖子 → 前 10 次 201、**第 11 次精确 429**（RATE_LIMITED + 中文提示）✓
3. media 列表接口（无尾斜杠）200 ✓

### 过程修复

- Hono `route()` 挂载下 `get('/')` 不匹配带尾斜杠路径（`/audit/` 404、`/audit` 200）——前端 audit/media 列表调用去掉尾斜杠（此坑记入部署文档常见问题前的排查记录）

## 项目状态总结（2026-11-29）

M0~M5 全部完成。postix 具备生产部署条件（流程见 [04-deployment.md](./04-deployment.md)）：

- 鉴权：WK 跨服务 JWT（Ed25519，12h），多行业 scopes，行业/权限/部署三层隔离
- 发布：X / LinkedIn / Reddit 三平台，X+LinkedIn 带图，按平台独立文案，D1 队列 + cron 状态机（原子抢占/退避重试/AUTH 刷新/TIMEOUT 转人工）
- 媒体：两步代理上传 R2、存储治理（用量/引用三级删除/批量清理/孤儿回收）
- 加固：审计全链路、KV 限流、日历视图、404

**真实平台联调仍需**（代码外人工步骤）：X/LinkedIn/Reddit 开发者后台建 App + 登记 redirect URI + 配置生产 Secrets（见部署文档 §3/§5）。
