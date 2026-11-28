# postix 开发计划与进度

> 进度事实来源，每次开发完成后更新。总体设计见 [01-design.md](./01-design.md)。

## 里程碑总览

| 里程碑             | 内容                                                                                     | 状态                  |
| ------------------ | ---------------------------------------------------------------------------------------- | --------------------- |
| M0 工程骨架        | monorepo + wrangler 三环境 + health 路由 + cron 空实现 + 空 SPA + 验证管道               | ✅ 完成（2026-11-28） |
| M1 鉴权闭环        | WK cross-token 端点 + 权限码种子 + postix 验签/scopes 中间件 + /me + SPA 入口 + 行业切换 | ✅ 完成（2026-11-29） |
| M2 单平台闭环（X） | provider 框架 + D1 业务表 migration + X 绑定/发布 + cron 调度器 + 重试/重发 + 帖子 CRUD  | ⬜ 未开始             |
| M3 多平台          | LinkedIn、Reddit + 按平台文案 override + 限制提示                                        | ⬜ 未开始             |
| M4 媒体库          | 直传 R2 + 存储治理（用量/引用/批量清理）+ 带图发布                                       | ⬜ 未开始             |
| M5 加固            | 日历视图 + 审计查询 + 限流 + 部署文档                                                    | ⬜ 未开始             |

## 设计决策记录（对应 01-design.md §14.1）

- [x] D1 前端栈：Vue 3 + Element Plus + Pinia —— 2026-11-28 确认
- [ ] D2 首批平台：X + LinkedIn + Reddit（建议项）
- [x] D3 JWT 有效期 12h + 过期回 WK 重新进入，M1 不做自动续期 —— 2026-11-29 随 M1 落地确认
- [ ] D4 按平台文案 override 放 M2（建议项）
- [ ] D5 超时失败不自动重试，人工确认后重发（建议项）
- [ ] D6 项目名 postix 内部使用，开源/商用前再议名（提示项）
- [x] D7 WK 侧改动（cross-token 端点 + 权限码 + Admin 入口）—— 2026-11-29 完成，提交在 WK develop 分支
- [x] D8 ALLOWED_INDUSTRIES 机制实现但默认不用 —— 2026-11-29 随 M1 落地（industry-scope.ts 的 assertDeploymentAllowsIndustry）

## M1 完成记录（2026-11-29）

### postix 侧

- **端口变更**：本地 Worker 8787 → **8799**、Admin dev 5173 → **5174**（与 WK dev 冲突，两工程需同时联调）；`POSTIX_PUBLIC_URL` 同步更新
- worker：jose（Ed25519 验签）+ `auth/cross-token.ts`（验签 + payload 结构校验，兼容 PEM/裸 base64）+ `auth/industry-scope.ts`（移植 WK `canAccessIndustry`/`resolveIndustryScope` 纯函数 + `assertDeploymentAllowsIndustry` 部署级限制）+ `middleware/auth.ts`（traceId/verifyJwt/resolveIndustry/requirePermission）+ `routes/admin-me.ts`（GET /api/v1/me）
- shared：`IndustryScope` 增加可选行业名 `n`（WK 签发端查 `plat_industries` 填充，仅展示用）、`MeResponseData`、`SOCIAL_PERMISSIONS` 常量
- SPA：session store（JWT payload 解码 + 行业选择持久化 + 范围校正）、X-Industry-Id 注入、401 统一弹窗引导回 WK、行业切换器（GLOBAL 可切平台级）、粘贴令牌备用入口（`#token=` fragment 被拦截时）
- dev 工具：`scripts/generate-cross-token-keys.mjs`（Ed25519 密钥对，私钥给 WK/公钥给 postix）、`scripts/sign-dev-cross-token.mjs`（WK 不可用时本地签发联调令牌）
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
