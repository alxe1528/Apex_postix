import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import pluginVue from 'eslint-plugin-vue';
import vueParser from 'vue-eslint-parser';

export default tseslint.config(
	{
		ignores: ['dist/**', 'node_modules/**', '.wrangler/**', 'public/**', 'apps/admin/auto-imports.d.ts', 'apps/admin/components.d.ts'],
	},
	js.configs.recommended,
	...tseslint.configs.recommended,
	...pluginVue.configs['flat/essential'],
	{
		files: ['**/*.vue'],
		languageOptions: {
			parser: vueParser,
			globals: {
				Event: 'readonly',
				File: 'readonly',
				HTMLDivElement: 'readonly',
				HTMLInputElement: 'readonly',
				HTMLElement: 'readonly',
				HTMLStyleElement: 'readonly',
				HTMLTextAreaElement: 'readonly',
				MutationObserver: 'readonly',
				ResizeObserver: 'readonly',
				cancelAnimationFrame: 'readonly',
				document: 'readonly',
				crypto: 'readonly',
				performance: 'readonly',
				requestAnimationFrame: 'readonly',
				setTimeout: 'readonly',
				window: 'readonly',
			},
			parserOptions: {
				parser: tseslint.parser,
				sourceType: 'module',
				ecmaVersion: 'latest',
			},
		},
	},
	{
		files: ['**/*.ts'],
		languageOptions: {
			ecmaVersion: 'latest',
			sourceType: 'module',
		},
	},
	{
		files: ['scripts/**/*.mjs'],
		languageOptions: {
			ecmaVersion: 'latest',
			sourceType: 'module',
			globals: {
				Buffer: 'readonly',
				URL: 'readonly',
				console: 'readonly',
				fetch: 'readonly',
				process: 'readonly',
			},
		},
	},
);
