import { importSPKI, jwtVerify } from 'jose';
import type { CrossTokenPayload } from '@postix/shared';
import { unauthorizedError } from '../errors';

const CROSS_TOKEN_ISSUER = 'apex-wk';
const CROSS_TOKEN_AUDIENCE = 'postix';
const CROSS_TOKEN_KEY_ALG = 'Ed25519';

/**
 * 验证 WK 签发的跨服务 JWT（Ed25519 / EdDSA）。
 * 公钥来自 Workers Secret CROSS_TOKEN_PUBLIC_KEY（SPKI PEM，见 scripts/postix-generate-cross-token-keys.mjs）。
 */
export async function verifyCrossToken(token: string, publicKeyPem: string): Promise<CrossTokenPayload> {
	let payload: Record<string, unknown>;
	try {
		const key = await importSPKI(normalizePem(publicKeyPem), CROSS_TOKEN_KEY_ALG, { extractable: false });
		const verified = await jwtVerify(token, key, {
			issuer: [CROSS_TOKEN_ISSUER],
			audience: CROSS_TOKEN_AUDIENCE,
			// exp 校验由 jose 默认执行
		});
		payload = verified.payload as Record<string, unknown>;
	} catch {
		// 验签失败/过期/格式错误统一为 401，不泄露具体原因
		throw unauthorizedError('Cross token is invalid or expired.');
	}

	const crossToken = parseCrossTokenPayload(payload);
	if (!crossToken) {
		throw unauthorizedError('Cross token payload is malformed.');
	}

	return crossToken;
}

function parseCrossTokenPayload(payload: Record<string, unknown>): CrossTokenPayload | null {
	const { sub, name, roles, perms, scopes } = payload as Partial<CrossTokenPayload> & { scopes?: unknown };
	if (typeof sub !== 'string' || typeof name !== 'string' || !Array.isArray(roles) || !Array.isArray(perms) || !Array.isArray(scopes)) {
		return null;
	}

	const normalizedScopes = scopes.flatMap((scope): CrossTokenPayload['scopes'] => {
		if (typeof scope !== 'object' || scope === null) {
			return [];
		}
		const record = scope as Record<string, unknown>;
		if (record.t === 'GLOBAL') {
			return [{ t: 'GLOBAL' }];
		}
		if (record.t === 'INDUSTRY' && typeof record.i === 'string') {
			return [{ t: 'INDUSTRY', i: record.i, n: typeof record.n === 'string' ? record.n : undefined }];
		}
		return [];
	});
	if (normalizedScopes.length === 0) {
		return null; // 无任何数据范围的令牌不授予任何访问
	}

	return {
		sub,
		name,
		roles,
		perms,
		scopes: normalizedScopes,
		iat: typeof payload.iat === 'number' ? payload.iat : 0,
		exp: typeof payload.exp === 'number' ? payload.exp : 0,
	};
}

/** 容忍裸 base64（无 PEM 头尾）输入，统一为 PEM 后导入。 */
function normalizePem(input: string): string {
	const trimmed = input.trim();
	if (trimmed.includes('BEGIN PUBLIC KEY')) {
		return trimmed;
	}

	const base64 = trimmed.replace(/\s+/g, '');
	return `-----BEGIN PUBLIC KEY-----\n${(base64.match(/.{1,64}/g) ?? []).join('\n')}\n-----END PUBLIC KEY-----`;
}
