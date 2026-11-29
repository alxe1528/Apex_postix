// 生成 WK↔postix 跨服务 JWT 的 Ed25519 密钥对（一次性操作，生成后各自配置）：
//   1. 私钥 → WK 工程 Workers Secret / 本地 .dev.vars 的 CROSS_TOKEN_PRIVATE_KEY（仅 WK 持有）
//   2. 公钥 → postix 工程 Workers Secret / 本地 .dev.vars 的 CROSS_TOKEN_PUBLIC_KEY
// 轮换时重新生成并双端同步（postix 支持多公钥可后续扩展，M1 为单公钥）。
// 用法：node scripts/postix-generate-cross-token-keys.mjs
import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');

const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

console.log('=== WK 侧（CROSS_TOKEN_PRIVATE_KEY，绝不外传）===');
console.log(privatePem);
console.log('=== postix 侧（CROSS_TOKEN_PUBLIC_KEY）===');
console.log(publicPem);
