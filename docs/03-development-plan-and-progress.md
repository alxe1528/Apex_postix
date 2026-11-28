# postix 开发计划与进度

> 进度事实来源，每次开发完成后更新。总体设计见 [01-design.md](./01-design.md)。

## 里程碑总览

| 里程碑             | 内容                                                                                           | 状态                  |
| ------------------ | ---------------------------------------------------------------------------------------------- | --------------------- |
| M0 工程骨架        | monorepo + wrangler 三环境 + health 路由 + cron 空实现 + 空 SPA + 验证管道                     | ✅ 完成（2026-11-28） |
| M1 鉴权闭环        | WK cross-token 端点 + 权限码 migration + postix 验签/scopes 中间件 + /me + SPA 入口 + 行业切换 | ⬜ 未开始             |
| M2 单平台闭环（X） | provider 框架 + D1 业务表 migration + X 绑定/发布 + cron 调度器 + 重试/重发 + 帖子 CRUD        | ⬜ 未开始             |
| M3 多平台          | LinkedIn、Reddit + 按平台文案 override + 限制提示                                              | ⬜ 未开始             |
| M4 媒体库          | 直传 R2 + 存储治理（用量/引用/批量清理）+ 带图发布                                             | ⬜ 未开始             |
| M5 加固            | 日历视图 + 审计查询 + 限流 + 部署文档                                                          | ⬜ 未开始             |

## 设计决策记录（对应 01-design.md §14.1）

- [x] D1 前端栈：Vue 3 + Element Plus + Pinia —— 2026-11-28 确认
- [ ] D2 首批平台：X + LinkedIn + Reddit（建议项）
- [ ] D3 JWT 有效期 12h + 过期回 WK 重新进入，M1 不做自动续期（建议项）
- [ ] D4 按平台文案 override 放 M2（建议项）
- [ ] D5 超时失败不自动重试，人工确认后重发（建议项）
- [ ] D6 项目名 postix 内部使用，开源/商用前再议名（提示项）
- [ ] D7 WK 侧改动（cross-token 端点 + 权限码 + Admin 入口）排期 —— M1 前置，待确认
- [ ] D8 ALLOWED_INDUSTRIES 机制实现但默认不用（建议项）

## M0 完成记录（2026-11-28）

- 工程结构：npm workspaces monorepo（对齐 WK）；根级 `wrangler.jsonc` / `wrangler-staging.jsonc` / `wrangler-production.jsonc`，`main` 指向 `apps/worker/src/index.ts`
- packages/shared：响应信封类型 + CrossTokenPayload 占位
- apps/worker：Hono 入口 + `/api/health`（统一信封）+ scheduled 空实现 + http/errors 助手 + vitest 3 例（workers 运行时）
- apps/admin：Vue 3 + Element Plus（全量引入）空壳：token fragment 读取、Bearer 注入 + 信封解包 client、health 首页
- 验证全部通过：`npm install` / `typecheck` / `lint` / `test`（3 passed）/ `build`（SPA 产物落位 `public/`）
- 端到端：`wrangler dev` 下 `/api/health` 返回 `{"ok":true,...}`，`/` 返回 SPA index.html
- git init（main 分支）+ 首次提交 `chore: M0 project skeleton`

## 下一步（M1 前置）

1. 确认 D3 / D7（尤其 WK 侧改动的排期）
2. WK 侧（在 apex_workers_develop 完成）：`POST /api/admin/v1/auth/cross-token` 端点 + `social:*` 权限码 migration + Admin「社媒工作台」入口按钮
3. postix 侧：jose 验签中间件 + scopes 纯函数移植 + `/api/v1/me` + SPA 登录引导页
