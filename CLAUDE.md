# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概览

postix 是 APEX 体系的社媒定时发布工具（参考 Postiz 的 Workers 精简重写版）：Cloudflare Workers + Hono + Zod + D1 + KV + R2 + Cron Triggers，可完全跑在免费计划上。多行业多用户模型对接 WK 后端（`../apex_workers_develop`）——用户/角色/权限/行业数据范围由 WK 签发的跨服务 JWT（Ed25519）携带，postix 只持公钥验签，不建独立用户体系。

用户交流、代码注释和所有项目文档均为中文。

## 常用命令

Windows PowerShell，先把内置 Node 22 加入 PATH：

```powershell
$env:Path = "D:\dev\endy\KvMoment\Apex\node22;$env:Path"
```

```powershell
npm run postix:dev               # Worker + SPA，http://127.0.0.1:8799（本地 D1/KV/R2 由 wrangler 模拟；8799 与 WK dev 的 8787 错开，可同时运行）
npm run postix:dev:admin         # Admin SPA Vite 热更新，http://127.0.0.1:5174（/api、/media 代理到 8799）
npm run postix:typecheck         # tsc（worker + worker/test）+ vue-tsc（admin）
npm run postix:lint              # eslint
npm run postix:test              # vitest（workers 运行时）；定向单个：npx vitest --run apps/worker/test/xxx.spec.ts
npm run postix:build             # SPA 构建到 public/，由 Worker Assets 托管
npm run postix:check             # format:check + lint + typecheck + test + build
npm run postix:db:migrate:local  # 本地 D1 migration
npm run postix:deploy:staging    # 构建 SPA + 部署 staging（先 postix:db:migrate:staging）
npm run postix:deploy:production # 构建 SPA + 部署生产；必须先跑 postix:check 和 postix:db:migrate:production
```

只改 Worker 后端时 `npm run postix:dev` 就够；改 Admin `.vue` 时两个终端都启动，访问 5174。

**命名约定**：全部 npm 脚本带 `postix:` 前缀、`scripts/` 下文件带 `postix-` 前缀——Apex 多工程共用一个 IDEA 窗口，避免与 WK 等工程的同名脚本混淆。

跨服务鉴权（WK ↔ postix）本地联调：

```powershell
node scripts/postix-generate-cross-token-keys.mjs    # 一次性生成密钥对：私钥给 WK，公钥进 postix .dev.vars
node scripts/postix-sign-dev-cross-token.mjs --key <私钥.pem> --name 张三 --industry <id> --ind-name <名称>   # WK 不可用时签发测试令牌
```

## 架构

npm workspaces monorepo + 单 Worker 入口 `apps/worker/src/index.ts`（Hono 路由 + scheduled cron 处理器）。

- 请求链路：浏览器 → Worker（assets `run_worker_first: ["/api/*", "/media/*"]`）→ `/api/*` 或 SPA 静态资源。响应信封统一 `{ ok: true, data, traceId }` / `{ ok: false, error: { code, message }, traceId }`。
- `packages/shared/src/index.ts` 是 Admin 与 Worker 共用的契约类型。
- `apps/admin/`（Vue 3 + Element Plus 全量引入 + Pinia + Vue Router）构建产物输出到根 `public/`，经 Worker Assets 发布。
- 分层：`apps/worker/src/domain/*-service.ts` 承载业务与 SQL；`routes/` 只做 Zod 校验和分发；平台接入在 `providers/`（每平台一个文件，一律 fetch 直调，不引平台 Node SDK）。

## 硬性约定

- **多行业隔离**：业务表前缀 `px_`，全部带 `industry_id`，业务 SQL 必须带隔离条件；行业归属由服务端从 JWT scopes 解析（移植 WK 的 `canAccessIndustry` / `resolveIndustryScope`），绝不信任前端传参作为授权依据。请求头 `X-Industry-Id` 只是"选择"，授权判断只看 JWT scopes。
- **不使用** Queues / Workflows / Hyperdrive / Durable Objects；发布调度只走 Cron Trigger + D1 队列表 `px_post_targets`（原子抢占 + 状态机，见 docs/01-design.md §6）。
- **D1**：已发布的 migration 不可改，只新增编号修正；先迁移数据库，再部署依赖新结构的代码。SQL 一律 `?` 占位 + `.bind()`，禁止拼字符串；注意 `deleted_at` 软删除。
- **Secrets**：只放本地 `.dev.vars`（不进 Git）或 Workers Secrets（`npx wrangler secret put NAME --config wrangler-*.jsonc`），绝不进 Git、文档、日志、Wrangler `vars` 或前端代码。
- **构建产物** `public/` 不手改；改 Admin 相关配置必须重跑 build/deploy。
- 开发完成后仅进行语法校验（typecheck / lint / build），不跑额外测试（APEX 全局约定）；优先给 SQL 行业隔离、权限判断、输入校验、发布状态机补测试。
- commit message 用简短英文前缀：`feat:`、`fix:`、`chore:`。

## 文档

- **docs/01-design.md** — 总体设计与待确认决策（§14.1）
- **docs/02-skeleton-plan.md** — M0 骨架规格（含落地差异记录）
- **docs/03-development-plan-and-progress.md** — 开发进度事实来源，每次开发完成后更新
- **docs/04-deployment.md** — 部署指南（资源创建/Secrets/WK 对接/平台回调/验证清单）

进度以文档为准，不以聊天记录为准。
