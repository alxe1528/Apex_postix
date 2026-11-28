import type { WorkerEnv } from '../env';

/**
 * 发布调度器（M0 骨架占位，M2 实现完整逻辑）。
 *
 * 每个 cron tick 的职责（见 docs/01-design.md §6.3）：
 *  1. 回收卡死：status='publishing' 且 claimed_at 超 5 分钟 → 回 pending
 *  2. 公平取件：按 industry 分组取到期待发 targets，总上限 PX_CRON_BATCH_SIZE
 *  3. 原子抢占：UPDATE ... SET status='publishing' WHERE id=? AND status='pending'（changes===1 才继续）
 *  4. 发布前检查 token 临期并刷新；provider.publish()；按错误分类回写状态机
 *  5. 全部 target 终态后回写 post 聚合状态；写审计
 *  6. 整点 tick 顺带：孤儿媒体标记（§8.6）
 */
export async function runPublisherTick(env: WorkerEnv): Promise<void> {
	const batchSize = Number(env.PX_CRON_BATCH_SIZE ?? '10');
	// M0：空实现，仅验证 cron 管道连通。
	console.log(`[postix] publisher tick noop (APP_ENV=${env.APP_ENV}, batch=${batchSize})`);
}
