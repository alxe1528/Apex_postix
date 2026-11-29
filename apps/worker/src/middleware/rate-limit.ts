import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../context';
import { rateLimitError } from '../errors';

/**
 * KV 计数限流（docs/01-design.md §12：M1 简单实现，不用付费 rate-limiting binding）。
 * 窗口固定 60s；KV get+put 非原子（并发下允许少量超限）——限流是滥用防护而非精确配额，可接受。
 */

const WINDOW_SECONDS = 60;

/** 通用写操作限流：每用户 30 次/分钟（创建/编辑/删除等全部写请求）。 */
export function writeRateLimitMiddleware(): MiddlewareHandler<AppEnv> {
	return rateLimit({ bucket: 'write', limit: 30 });
}

/** 帖子创建限流：每用户 10 次/分钟（发布类接口更严，防脚本刷队列）。 */
export function postCreateRateLimitMiddleware(): MiddlewareHandler<AppEnv> {
	return rateLimit({ bucket: 'post-create', limit: 10 });
}

function rateLimit(options: { bucket: string; limit: number }): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		// 只限写操作；GET/HEAD/OPTIONS 放行
		const method = c.req.method.toUpperCase();
		if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
			await next();
			return;
		}

		const payload = c.get('crossToken');
		const key = `ratelimit:${options.bucket}:${payload.sub}`;

		const current = Number((await c.env.CACHE.get(key)) ?? '0');
		if (current >= options.limit) {
			throw rateLimitError(`操作过于频繁（每分钟最多 ${options.limit} 次），请稍后再试。`);
		}

		// 首次计数带 TTL；窗口内递增保留原 TTL（KV 无剩余 TTL 查询，用固定窗口近似）
		await c.env.CACHE.put(key, String(current + 1), { expirationTtl: WINDOW_SECONDS });
		await next();
	};
}
