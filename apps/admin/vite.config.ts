import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// M0：SPA 部署在站点根路径（postix 无独立站前台）。
// 生产如需混淆路径（对齐 WK 的 /console-xxxx 模式），在部署脚本里改 base，M0 不做。
// 本地端口 5174：与 WK Admin dev（5173）错开，两个后台可同时运行联调；Worker 本地端口 8799（见 wrangler.jsonc）。
const workerTarget = 'http://127.0.0.1:8799';

export default defineConfig({
	base: '/',
	publicDir: false,
	plugins: [vue()],
	server: {
		port: 5174,
		proxy: {
			'/api': { target: workerTarget, changeOrigin: true },
			'/media': workerTarget,
		},
	},
	build: {
		outDir: '../../public',
		emptyOutDir: true,
		sourcemap: false,
	},
});
