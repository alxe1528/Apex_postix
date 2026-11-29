# postix 部署指南

> 适用：首次部署到 Cloudflare（staging / production / 跨账号分行业部署）与升级发布。
> 前置阅读：[01-design.md](./01-design.md)（§3 鉴权、§11 部署拓扑）。
> 所有命令在 `apex_workers_postix` 仓库根执行，Node 22（`$env:Path = "D:\dev\endy\KvMoment\Apex\node22;$env:Path"`）。

---

## 1. 前置条件

- Cloudflare 账号（**免费计划即可**：D1/KV/R2/Cron Triggers/Workers Assets 全免费）
- 部署域名（workers.dev 可用；生产建议自定义域，媒体需另备一个 R2 公开域）
- WK（apex_workers_develop）已部署且后台可登录（postix 的用户/权限来源）
- 各社媒平台开发者后台账号（按需：X / LinkedIn / Reddit）

## 2. Cloudflare 资源创建（一次性）

```powershell
npx wrangler login
npx wrangler d1 create postix-production          # 记下 database_id
npx wrangler kv namespace create CACHE            # 记下 namespace id
npx wrangler r2 bucket create postix-media-production
```

回填 `wrangler-production.jsonc`：

```jsonc
"d1_databases": [{ "binding": "DB", "database_name": "postix-production", "database_id": "<记下的id>" }],
"kv_namespaces": [{ "binding": "CACHE", "id": "<记下的id>" }],
```

并修改变量：`POSTIX_PUBLIC_URL`（本部署公网地址）。

**R2 公开域**（媒体发布必需——平台要能公网拉取图片）：

```powershell
npx wrangler r2 bucket info postix-media-production   # 或在 Cloudflare 控制台 Settings → Public Access
```

绑定自定义域（如 `media-postix.example.com`）后，把该域配为环境变量 `MEDIA_PUBLIC_URL`（写入 wrangler vars）。未配置时回落 `POSTIX_PUBLIC_URL` 走 Worker 路由（可用但占 Worker 请求量）。

## 3. Secrets 配置

密钥对生成（Ed25519）：

```powershell
node scripts/postix-generate-cross-token-keys.mjs
# 私钥 → WK 侧；公钥 → 本部署 CROSS_TOKEN_PUBLIC_KEY
```

```powershell
npx wrangler secret put CROSS_TOKEN_PUBLIC_KEY --config wrangler-production.jsonc   # 公钥（PEM 全文或裸 base64）
npx wrangler secret put ENCRYPTION_KEY --config wrangler-production.jsonc           # openssl rand -base64 32
# 按平台追加（未配置的平台在前端自动隐藏绑定入口）：
npx wrangler secret put X_CLIENT_ID --config wrangler-production.jsonc
npx wrangler secret put X_CLIENT_SECRET --config wrangler-production.jsonc
npx wrangler secret put LINKEDIN_CLIENT_ID --config wrangler-production.jsonc
npx wrangler secret put LINKEDIN_CLIENT_SECRET --config wrangler-production.jsonc
npx wrangler secret put REDDIT_CLIENT_ID --config wrangler-production.jsonc
npx wrangler secret put REDDIT_CLIENT_SECRET --config wrangler-production.jsonc
```

## 4. WK 侧对接（一次性 + 每环境）

1. WK 环境 Secrets 配 `CROSS_TOKEN_PRIVATE_KEY`（与上一步私钥配对；本地 `.dev.vars` 多行 PEM 需单行化——裸 base64 或 `\n` 转义）
2. WK 环境 vars 配 `POSTIX_URL` = 本部署地址（local=`http://127.0.0.1:8799`；dev/staging/production 回填实际地址）
3. WK 执行权限种子：`npm run db:seed:production:permissions`（含 `social:view` / `social:post` / `social:integration:manage`，幂等）
4. WK Admin 用户菜单出现「社媒工作台 / 复制工作台令牌」即对接成功（需 `social:view` 权限的角色：SUPER_ADMIN / INDUSTRY_ADMIN / OPERATOR 默认有）

## 5. 平台开发者后台登记回调 URL（每平台、每部署域名）

| 平台     | 后台                                                             | 回调 URL                                                    |
| -------- | ---------------------------------------------------------------- | ----------------------------------------------------------- |
| X        | developer.twitter.com（App 设置 → User authentication settings） | `{POSTIX_PUBLIC_URL}/api/v1/integrations/callback/x`        |
| LinkedIn | developer.linkedin.com（App → Auth → Redirect URLs）             | `{POSTIX_PUBLIC_URL}/api/v1/integrations/callback/linkedin` |
| Reddit   | reddit.com/prefs/apps（web app 类型）                            | `{POSTIX_PUBLIC_URL}/api/v1/integrations/callback/reddit`   |

X 还需勾选 OAuth 2.0、读写权限；LinkedIn 产品勾选 "Share on LinkedIn" + "Sign In with LinkedIn using OpenID Connect"；Reddit App 类型选 web app。
**换域名/新部署必须重新登记**，否则绑定回跳 404/redirect_uri mismatch。

## 6. 部署

```powershell
# 先迁移数据库（顺序反了会出现 DB_QUERY_FAILED）
npm run postix:db:migrate:production
# 全量门禁 + 构建 SPA + 部署
npm run postix:check
npm run postix:deploy:production
```

## 7. 部署后验证清单

- [ ] `GET {POSTIX_PUBLIC_URL}/api/health` → `{"ok":true,...}`
- [ ] `GET /` 返回 SPA 首页（postix · 社媒工作台）
- [ ] WK 后台登录 → 用户菜单「社媒工作台」→ 新窗口打开 postix 且身份正确（无 401/403）
- [ ] 多行业账号切换行业；GLOBAL 账号平台级视图
- [ ] 绑定一个平台账号（如 X）→ 平台授权回跳 → 「平台账号」页出现绑定（需 §5 回调已登记 + §3 凭证已配）
- [ ] 创建一条"立即发布"的测试帖 → 1 分钟内 cron 执行 → 详情页看 target 状态流转
- [ ] 上传一张图片 → `/media/...` 公网可访问（或 R2 公开域）
- [ ] 审计页有记录

## 8. 升级发布流程

```powershell
git pull
npm install
npm run postix:check
npm run postix:db:migrate:production   # 有新 migration 时（先迁移后部署）
npm run postix:deploy:production
```

已发布的 migration 不可修改，只能新增编号修正。新增平台时：`providers/{platform}.ts` + registry 注册 + env secrets + §5 回调登记。

## 9. 分行业部署（可选拓扑）

同一份代码部署到独立 Cloudflare 账号/项目服务部分行业：

1. 按 §2~§6 全流程建一套（D1/KV/R2/secrets 独立）
2. `wrangler-*.jsonc` 的 vars 加 `ALLOWED_INDUSTRIES`（逗号分隔的行业 id），行业 id 从 WK `plat_industries` 取
3. JWT scopes + 部署配置双重校验；未列行业一律 403

## 10. 常见问题

| 症状                          | 原因 → 处理                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------------- |
| Worker 入口 200 但 JS/CSS 404 | 部署前未跑 build → 重跑 `npm run postix:deploy:*`（脚本含 build）                            |
| 帖子到点不发布                | cron 未触发（部署配置 `triggers.crons`）或 target `needs_review=1`（超时转人工，详情页重发） |
| 绑定回跳"state 无效"          | KV `CACHE` 未绑定 / 授权页停留超 10 分钟 → 重新发起绑定                                      |
| 发布失败 AUTH 且刷新无效      | 平台令牌过期且无 refresh token（LinkedIn 消费级 App 60 天）→ 解绑重绑                        |
| 媒体删除被 409 阻断           | 该媒体被待发帖引用（预期行为）→ 先取消/编辑帖子移除附件                                      |
| 401 频繁                      | cross-token 12h 过期 → WK 后台重新进入；WK 换私钥后旧令牌全部失效（预期）                    |
