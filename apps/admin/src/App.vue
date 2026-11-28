<template>
	<el-container class="app-shell">
		<el-header class="app-header">
			<div class="app-title">postix · 社媒工作台</div>
			<div class="app-header-right">
				<el-tag v-if="session.hasToken" type="success" size="small">已携带接入令牌</el-tag>
				<el-tag v-else type="info" size="small">未接入（M1 对接 WK 令牌）</el-tag>
			</div>
		</el-header>
		<el-main class="app-main">
			<router-view />
		</el-main>
	</el-container>
</template>

<script setup lang="ts">
import { useSessionStore } from './stores/session';

const session = useSessionStore();
session.bootstrap();
</script>

<style scoped>
.app-shell {
	height: 100vh;
}

.app-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	border-bottom: 1px solid var(--el-border-color-light);
}

.app-title {
	font-weight: 600;
}

.app-header-right {
	display: flex;
	gap: 8px;
}

.app-main {
	max-width: 1200px;
	width: 100%;
	margin: 0 auto;
}
</style>
