import type { CrossTokenPayload } from '@postix/shared';
import type { WorkerEnv } from './env';

/** Hono 应用环境：bindings + 请求级变量（由 middleware 注入，见 middleware/auth.ts）。 */
export type AppEnv = {
	Bindings: WorkerEnv;
	Variables: {
		traceId: string;
		crossToken: CrossTokenPayload;
		industryId: string | null;
	};
};
