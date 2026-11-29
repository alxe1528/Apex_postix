// 本地联调工具：WK 不可用时用私钥直接签发跨服务 JWT，验证 postix 侧验签/行业解析闭环。
// 前置：先用 scripts/postix-generate-cross-token-keys.mjs 生成密钥对，公钥已配入 postix .dev.vars。
// 用法：
//   node scripts/postix-sign-dev-cross-token.mjs --key <私钥PEM文件路径> --name 张三 \
//     [--global] [--industry <id> --ind-name <名称>] [--industry <id2> --ind-name <名称2> ...]
//   # 输出 JWT 后：curl -H "Authorization: Bearer <JWT>" -H "X-Industry-Id: <id>" http://127.0.0.1:8799/api/v1/me
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
function argAfter(flag) {
	const index = args.indexOf(flag);
	return index >= 0 ? args[index + 1] : undefined;
}

const keyPath = argAfter('--key');
const userName = argAfter('--name') ?? '本地联调用户';

// 解析 --industry <id> 与其后就近的 --ind-name <名称>
const scopes = [];
for (let i = 0; i < args.length; i++) {
	if (args[i] === '--industry') {
		const id = args[i + 1];
		const nameIndex = args.indexOf('--ind-name', i);
		const name = nameIndex >= 0 && nameIndex < args.indexOf('--industry', i + 1) ? args[nameIndex + 1] : undefined;
		scopes.push({ t: 'INDUSTRY', i: id, n: name ?? id });
	} else if (args[i] === '--global') {
		scopes.push({ t: 'GLOBAL' });
	}
}

if (!keyPath) {
	console.error(
		'用法：node scripts/postix-sign-dev-cross-token.mjs --key <私钥PEM文件> --name <用户名> [--global] [--industry <id> --ind-name <名称>]',
	);
	process.exit(1);
}
if (!scopes.length) {
	console.error('至少提供 --global 或 --industry <id> 之一');
	process.exit(1);
}

const header = { alg: 'EdDSA', crv: 'Ed25519', typ: 'JWT' };
const now = Math.floor(Date.now() / 1000);
const payload = {
	iss: 'apex-wk',
	aud: 'postix',
	sub: 'dev-user-0001',
	name: userName,
	roles: ['SUPER_ADMIN'],
	perms: ['social:view', 'social:post', 'social:integration:manage'],
	scopes,
	iat: now,
	exp: now + 12 * 3600,
};

const b64url = (input) => Buffer.from(JSON.stringify(input)).toString('base64url');
const signingInput = `${b64url(header)}.${b64url(payload)}`;
const privateKey = createPrivateKey(readFileSync(keyPath, 'utf8'));
const signature = sign(null, Buffer.from(signingInput), privateKey);

console.log(`${signingInput}.${signature.toString('base64url')}`);
