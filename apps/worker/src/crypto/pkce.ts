/** PKCE（RFC 7636，S256）：X 等 OAuth 2.0 平台授权码流程防截获。 */

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** code_verifier：43~128 字符随机串（base64url，64 字节熵）。 */
export function generateCodeVerifier(): string {
	return toBase64Url(crypto.getRandomValues(new Uint8Array(64)));
}

/** code_challenge：base64url(SHA-256(code_verifier))。 */
export async function deriveCodeChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	return toBase64Url(new Uint8Array(digest));
}

/** OAuth state：32 字节随机 hex。 */
export function generateState(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
