import { conflictError } from '../errors';
import type { WorkerEnv } from '../env';

/**
 * 平台 token 落库加密：AES-GCM（密钥来自 Workers Secret ENCRYPTION_KEY，32 字节 base64）。
 * 密文格式：base64(iv[12] || ciphertext)。解密即用即弃，密文永不下发前端、不进日志。
 */

function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
	const binary = atob(value);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

async function importKey(env: WorkerEnv): Promise<CryptoKey> {
	const raw = env.ENCRYPTION_KEY?.trim();
	if (!raw) {
		throw conflictError('ENCRYPTION_KEY is not configured on this deployment.');
	}

	const keyBytes = fromBase64(raw);
	if (keyBytes.length !== 32) {
		throw conflictError('ENCRYPTION_KEY must be base64 of 32 bytes.');
	}

	return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(env: WorkerEnv, plaintext: string): Promise<string> {
	const key = await importKey(env);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
	const combined = new Uint8Array(iv.length + ciphertext.byteLength);
	combined.set(iv);
	combined.set(new Uint8Array(ciphertext), iv.length);
	return toBase64(combined);
}

export async function decryptSecret(env: WorkerEnv, encoded: string | null): Promise<string | null> {
	if (!encoded) {
		return null;
	}

	const key = await importKey(env);
	try {
		const combined = fromBase64(encoded);
		const iv = combined.slice(0, 12);
		const ciphertext = combined.slice(12);
		const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
		return new TextDecoder().decode(plaintext);
	} catch {
		// 密钥轮换或数据损坏：调用方按 AUTH 错误处理（提示重新绑定）
		return null;
	}
}
