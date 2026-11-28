// vite build (emptyOutDir: true) 会清空 public/，连带删除 .gitkeep 占位。
// 本脚本在 dev 前与 build 后运行，确保 public/ 目录始终存在——
// fresh clone 后未构建时直接 wrangler dev / deploy 才不会因 assets 目录缺失而失败。
import { mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('public', { recursive: true });
writeFileSync('public/.gitkeep', '');
