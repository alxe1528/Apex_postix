# migrations

D1 迁移目录。

- 命名：`0001_<说明>.sql` 起编号递增；**已发布的 migration 不可修改，只能新增编号修正**（APEX 全局约定）。
- M0 骨架阶段暂无业务表——`px_integrations` / `px_posts` / `px_post_targets` / `px_media` / `px_post_media_refs` / `px_audit_logs` 的建表 migration 在 M2 前按 docs/01-design.md §5 落地。
- 本地执行：`npm run db:migrate:local`；staging/production 先迁移再部署（顺序反了会出现 DB_QUERY_FAILED）。
- SQL 一律 `?` 占位 + `.bind()`，业务 SQL 必须带 `industry_id` 隔离条件。
