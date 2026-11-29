# postix 工程骨架搭建方案（M0）

> 版本：v0.2（已落地） · 日期：2026-11-28
> 前置：[01-design.md](./01-design.md)（总体设计）。
> 状态：**M0 已于 2026-11-28 按本方案落地，§1 全部 DoD 验证通过**。实际落地与初版方案的差异以 §8 落地差异记录为准。
> 范围：可运行的空壳——目录、构建链、类型检查、健康检查路由、空 SPA、CLAUDE.md。不含鉴权、业务表、平台接入（M1/M2）。

---

## 1. 目标与完成定义（DoD）

| #   | 验证项                                       | 命令/方式                                                            | 结果        |
| --- | -------------------------------------------- | -------------------------------------------------------------------- | ----------- |
| 1   | 依赖安装成功                                 | `npm install`                                                        | ✅          |
| 2   | 类型检查通过（worker + worker/test + admin） | `npm run postix:typecheck`                                           | ✅          |
| 3   | Lint 通过                                    | `npm run postix:lint`                                                | ✅          |
| 4   | Worker 启动，健康检查返回信封 JSON           | `npm run postix:dev` → `curl http://127.0.0.1:8787/api/health`       | ✅          |
| 5   | SPA dev server 启动且 /api 代理到 8787       | `npm run postix:dev:admin` → `curl http://127.0.0.1:5173/api/health` | ✅          |
| 6   | Admin 构建产物落位并由 Worker 托管           | `npm run postix:build` → 访问 8787 返回 SPA 首页                     | ✅          |
| 7   | vitest 单测可跑（workers 运行时）            | `npm run postix:test`                                                | ✅ 3 passed |
| 8   | git 仓库初始化，首次 commit 完成             | `git log`                                                            | ✅          |

> 注：DoD 表中 8787/5173 为 M0 当时端口；M1 起改为 8799/5174（与 WK dev 错开）。脚本名于 2026-11-29 统一加 `postix:` 前缀（见 §8 差异 #10），M0 时原名无前缀。

遵循 APEX 全局约定：开发完成后仅做语法校验（typecheck / lint / build），不跑额外测试（骨架内置 health spec 仅作管道验证）。

## 2. 前置条件

- Node 22：`$env:Path = "D:\dev\endy\KvMoment\Apex\node22;$env:Path"`（所有命令前）
- npm 10+（Node 22 自带）；工程用 **npm workspaces**（对齐 WK，不引入 pnpm）
- 目录：`D:\dev\endy\KvMoment\Apex\apex_src\apex_workers_postix`
- git 仓库初始化：`git init -b main`

## 3. 骨架文件清单（逐文件规格，已落地）

### 3.1 根目录

```
apex_workers_postix/
├── CLAUDE.md                    # 项目指引
├── package.json                 # npm workspaces 根（workspaces: apps/* + packages/*）
├── wrangler.jsonc               # local：main 指向 apps/worker/src/index.ts
├── wrangler-staging.jsonc       # staging 占位（部署前回填资源 ID）
├── wrangler-production.jsonc    # production 占位（部署前回填资源 ID）
├── tsconfig.json                # worker/shared 共用编译选项（admin 独立 tsconfig）
├── eslint.config.js             # flat config（TS + Vue，对齐 WK）
├── vitest.config.mts            # @cloudflare/vitest-plugin（workers 运行时）
├── .prettierrc                  # 对齐 WK（useTabs/单引号/分号/printWidth 140）
├── .gitignore
├── .npmrc                       # legacy-peer-deps=true（对齐 WK）
├── .dev.vars.example            # 本地 secrets 样例（真值进 .dev.vars，不进 Git）
├── public/                      # Admin SPA 构建产物（内容 gitignore，仅留 .gitkeep）
└── docs/                        # 01 / 02 / 03 三份文档
```

**根 package.json scripts（`npm run` 从根执行；全部带 `postix:` 前缀，见 §8 差异 #10）**

```jsonc
{
	"postix:dev": "node scripts/postix-ensure-public-dir.mjs && wrangler dev --config wrangler.jsonc",
	"postix:dev:admin": "npm run postix:dev -w @postix/admin",
	"postix:build": "npm run postix:build -w @postix/admin && node scripts/postix-ensure-public-dir.mjs",
	"postix:typecheck": "tsc -p tsconfig.json && tsc -p apps/worker/test/tsconfig.json && npm run postix:typecheck -w @postix/admin",
	"postix:lint": "eslint .",
	"postix:test": "vitest --run",
	"postix:check": "npm run postix:format:check && npm run postix:lint && npm run postix:typecheck && npm run postix:test && npm run postix:build",
	"postix:db:migrate:local": "wrangler d1 migrations apply DB --local --config wrangler.jsonc",
	"postix:deploy:staging": "npm run postix:build && wrangler deploy --config wrangler-staging.jsonc",
}
```

**根 tsconfig.json 关键选项**（对齐 WK 严格度；admin 有独立 tsconfig）：`strict: true`、`module: es2022`、`moduleResolution: bundler`、`target: es2024`、`noEmit`、`skipLibCheck: true`、`types: ["@cloudflare/workers-types"]`、paths 映射 `@postix/shared`。

**依赖版本对齐 WK 当前锁定**：wrangler ^4、vitest ~4.1、@cloudflare/vitest-plugin ^1、typescript ^5.5、eslint ^10 + typescript-eslint ^8、prettier ^3.9；worker 运行时依赖仅 `hono` ^4.13 / `zod` ^4.6 / `@postix/shared`。

### 3.2 packages/shared（契约包）

```
packages/shared/
├── package.json            # @postix/shared，main/types: src/index.ts（源码直引，同 WK）
├── tsconfig.json           # extends 根 tsconfig
└── src/index.ts
```

内容：`ApiOk` / `ApiErr` / `ApiResponse` 统一信封类型 + `IndustryScope` / `CrossTokenPayload`（M1 消费）。

### 3.3 apps/worker

```
apps/worker/
├── package.json            # @postix/worker：hono + zod + @postix/shared
├── tsconfig.json           # extends 根 tsconfig
├── migrations/README.md   # migration 约定说明（业务表 M2 前落地）
├── src/
│   ├── index.ts            # Hono 入口 + /api/health + scheduled 挂载 + onError 统一错误信封
│   ├── env.ts              # WorkerEnv（DB/MEDIA/CACHE/ASSETS + vars + secrets，secrets 可选）
│   ├── http.ts             # ok()/fail()/traceId()
│   ├── errors.ts           # ApiError + ApiErrorStatus 字面量状态码联合
│   ├── middleware/         # M1: verifyJwt / resolveIndustry / requirePermission
│   ├── auth/               # M1: jose 验签、industry-scope 纯函数移植
│   ├── routes/             # M1+: admin-*.ts
│   ├── domain/             # M2+: 业务 service（SQL）
│   ├── providers/          # M2+: 平台 provider
│   ├── cron/publisher.ts   # 发布调度器（M0 空实现，逻辑见 01-design §6.3）
│   └── crypto/             # M2: AES-GCM、Ed25519 封装
└── test/
    ├── tsconfig.json
    └── health.spec.ts      # 信封助手 3 例（管道验证）
```

**wrangler 三环境配置在仓库根**（不在 apps/worker 内，对齐 WK 布局），local 关键内容：

```jsonc
{
	"name": "postix",
	"main": "apps/worker/src/index.ts",
	"compatibility_date": "2026-09-14",
	"assets": {
		"directory": "./public",
		"binding": "ASSETS",
		"run_worker_first": ["/api/*", "/media/*"],
		"not_found_handling": "single-page-application",
	},
	"triggers": { "crons": ["* * * * *"] },
	"vars": { "APP_ENV": "local", "POSTIX_PUBLIC_URL": "http://127.0.0.1:8787", "PX_CRON_BATCH_SIZE": "10" },
	"d1_databases": [{ "binding": "DB", "database_name": "postix_local", "database_id": "00000000-…" }],
	"kv_namespaces": [{ "binding": "CACHE", "id": "00000000-…" }],
	"r2_buckets": [{ "binding": "MEDIA", "bucket_name": "postix-media-local" }],
}
```

> 注意：
>
> - `run_worker_first` 数组只对列出的前缀（/api、/media）生效，其余路径直接走 Assets；SPA 部署在根路径，`not_found_handling: single-page-application` 兜底前端路由。
> - **不开启 `nodejs_compat`**：依赖全部是 Web 标准 API（fetch/WebCrypto），保持运行时最小面。
> - Secrets（`CROSS_TOKEN_PUBLIC_KEY`、`ENCRYPTION_KEY`）M1 起才有消费者，env 类型中为可选，M0 不配置也能启动。
> - 本地开发无需真实资源：wrangler dev 对 D1/KV/R2 全部本地模拟，id 填零占位即可。

### 3.4 apps/admin（Vue 3 SPA 骨架）

```
apps/admin/
├── package.json            # @postix/admin：vue/vue-router/pinia/element-plus/icons；dev: vite、@vitejs/plugin-vue、vue-tsc
├── vite.config.ts          # base '/'；proxy /api、/media → 8787；outDir '../../public'
├── tsconfig.json           # 独立；types: [vite/client, element-plus/global]
├── index.html
└── src/
    ├── main.ts             # createApp + ElementPlus 全量引入 + pinia + router
    ├── App.vue             # 布局壳：标题 + 令牌状态 tag + router-view；启动时 session.bootstrap()
    ├── router/index.ts     # "/" → HomePage（懒加载）
    ├── stores/session.ts   # token 状态（M1 扩展 payload 解析/行业切换）
    ├── api/token.ts        # #token= fragment 读取 → localStorage → URL 清痕
    ├── api/client.ts       # Bearer 注入 + 信封解包 + ApiRequestError + 401 清 token
    ├── api/health.ts       # GET /api/health
    └── pages/HomePage.vue  # 健康检查展示 + M0 阶段说明
```

**Element Plus 全量引入**（`app.use(ElementPlus)` + 完整 CSS + `element-plus/global` 类型），未用 unplugin 按需 resolver：后台工具优先稳妥，gzip 后约 350KB 可接受，按需优化后置 M5。

**vite.config.ts 关键**

```ts
export default defineConfig({
	base: '/',
	publicDir: false,
	plugins: [vue()],
	server: {
		port: 5173,
		proxy: {
			'/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
			'/media': 'http://127.0.0.1:8787',
		},
	},
	build: { outDir: '../../public', emptyOutDir: true, sourcemap: false },
});
```

### 3.5 CLAUDE.md（已生成）

项目定位、与 WK 关系、常用命令、架构、硬性约定（多行业隔离 / 不用 Queues/Workflows/DO / D1 规则 / Secrets 规则 / 分层纪律）、文档索引。见仓库根 `CLAUDE.md`。

## 4. 远程资源初始化（staging/production 部署时，一次性）

本地开发不需要真建（wrangler dev 本地模拟，id 零占位）。远程部署时执行并回填配置：

```powershell
npx wrangler d1 create postix-staging                       # 取 database_id 回填 wrangler-staging.jsonc
npx wrangler kv namespace create CACHE                      # 取 id 回填
npx wrangler r2 bucket create postix-media-staging
npx wrangler secret put CROSS_TOKEN_PUBLIC_KEY --config wrangler-staging.jsonc
npx wrangler secret put ENCRYPTION_KEY --config wrangler-staging.jsonc
```

## 5. git 初始化与首次提交

```bash
git init -b main
git add .
git commit -m "chore: M0 project skeleton (monorepo + worker + admin shell)"
```

commit message 前缀遵循 APEX 约定（`feat:` / `fix:` / `chore:`）。

## 6. 对设计决策的依赖关系

| 骨架部分           | 依赖决策                | 说明                             |
| ------------------ | ----------------------- | -------------------------------- |
| apps/admin 技术栈  | D1（Vue3+Element Plus） | 已确认（2026-11-28）             |
| wrangler 绑定/目录 | 无                      | D1/KV/R2/Cron 均已在前置讨论确定 |
| 其余全部           | 无                      | 骨架不含业务代码                 |

D2~D8 只阻塞 M1/M2 的具体内容，不阻塞骨架。

## 7. M1 衔接点（骨架预留）

- `middleware/`、`auth/`、`routes/`、`domain/`、`providers/`、`crypto/` 空目录已就位
- `index.ts` 注释标明 M1 挂载点（`app.use('/api/v1/*', verifyJwt)` 位置）
- `packages/shared` 已含 CrossTokenPayload 契约
- admin `stores/session.ts` 与 `api/client.ts` 已含 token 存取与 401 处理骨架，M1 只填实现

## 8. 落地差异记录（实际构建 vs 初版方案 v0.1）

M0 实际落地与初版方案的差异，全部以本节为准：

| #   | 差异                                                                                           | 原因                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | 包管理 npm workspaces，非 pnpm                                                                 | WK 实际用 npm workspaces（.npmrc legacy-peer-deps），对齐 WK 而非引入新工具链                                                        |
| 2   | wrangler 三环境配置在仓库根，`main` 指向 `apps/worker/src/index.ts`                            | 对齐 WK 布局（初版方案误放在 apps/worker 内）                                                                                        |
| 3   | SPA 构建产物输出到根 `public/`，SPA 部署在根路径（非 /admin 子路径）                           | postix 无独立站前台，根路径即应用；assets `not_found_handling: single-page-application` 兜底前端路由                                 |
| 4   | Element Plus 全量引入，未用 unplugin 按需 resolver                                             | 消除按需导入与 vue-tsc 类型解析的耦合，骨架阶段优先稳妥                                                                              |
| 5   | errors.ts 用 `ApiErrorStatus` 字面量状态码联合                                                 | Hono 4 的 `c.json()` 要求 `ContentfulStatusCode` 字面量类型，不接受 `number`                                                         |
| 6   | vitest 配置为根级 `vitest.config.mts`                                                          | 对齐 WK（@cloudflare/vitest-plugin，跑在 workers 运行时）                                                                            |
| 7   | 单一根 tsconfig（worker/shared extends），未拆 tsconfig.base.json                              | 对齐 WK 实际做法，减少一层间接                                                                                                       |
| 8   | 骨架实为「信封助手」单测 3 例（非 HTTP 路由用例）                                              | 验证目标同为管道连通（vitest + workers 运行时）；路由级测试随 M1 中间件一起补                                                        |
| 9   | 新增 `scripts/postix-ensure-public-dir.mjs`（原名 ensure-public-dir.mjs），dev 前/build 后运行 | vite `emptyOutDir` 会清空 public/ 连带删除 .gitkeep 占位；重建保证 fresh clone 未构建时 wrangler dev/deploy 不因 assets 目录缺失失败 |
| 10  | npm 脚本统一 `postix:` 前缀、scripts/ 文件统一 `postix-` 前缀（2026-11-29）                    | Apex 多工程共用同一 IDEA 窗口，与 WK 等工程的 dev/build/check 同名脚本区分                                                           |
