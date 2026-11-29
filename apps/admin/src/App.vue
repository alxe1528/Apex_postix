<template>
	<el-container class="app-shell">
		<el-header class="app-header">
			<div class="app-header-left">
				<span class="app-title">postix · 社媒工作台</span>
				<nav v-if="session.hasToken" class="app-nav">
					<RouterLink to="/posts" class="nav-link">帖子队列</RouterLink>
					<RouterLink to="/media" class="nav-link">媒体库</RouterLink>
					<RouterLink to="/integrations" class="nav-link">平台账号</RouterLink>
					<RouterLink to="/audit" class="nav-link">审计</RouterLink>
				</nav>
			</div>
			<div class="app-header-right">
				<el-select
					v-if="showIndustrySwitcher"
					:model-value="session.selectedIndustryId ?? ''"
					class="industry-select"
					:clearable="session.isPlatformLevel"
					:placeholder="session.isPlatformLevel ? '平台级（全部行业）' : '选择行业'"
					size="small"
					@change="onIndustryChange"
				>
					<el-option v-for="industry in session.industries" :key="industry.id" :value="industry.id" :label="industry.name" />
				</el-select>
				<span v-if="session.identity" class="user-name">{{ session.identity.name }}</span>
				<el-tag v-if="session.hasToken" type="success" size="small">令牌有效</el-tag>
				<el-tag v-else type="info" size="small">未接入</el-tag>
			</div>
		</el-header>
		<el-main class="app-main">
			<router-view />
		</el-main>
	</el-container>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { ElMessageBox } from 'element-plus';
import { useSessionStore } from './stores/session';
import { UNAUTHORIZED_EVENT } from './api/token';

const session = useSessionStore();

/** 多行业账号或平台级账号显示行业切换器；单行业不显示（服务端自动解析）。 */
const showIndustrySwitcher = computed(() => session.industries.length > 1 || (session.isPlatformLevel && session.industries.length > 0));

function onIndustryChange(value: string | number | undefined): void {
	session.selectIndustry(typeof value === 'string' && value ? value : null);
}

function onUnauthorized(): void {
	void ElMessageBox.alert('接入令牌已过期或无效，请从 WK 后台的「社媒工作台」入口重新进入。', '令牌失效', {
		confirmButtonText: '知道了',
		type: 'warning',
	}).catch(() => undefined);
}

onMounted(() => {
	session.bootstrap();
	window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
});

onBeforeUnmount(() => {
	window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
});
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

.app-header-left {
	display: flex;
	align-items: center;
	gap: 24px;
}

.app-title {
	font-weight: 600;
}

.app-nav {
	display: flex;
	gap: 16px;
}

.nav-link {
	color: var(--el-text-color-primary);
	text-decoration: none;
	font-size: 14px;
}

.nav-link.router-link-active {
	color: var(--el-color-primary);
	font-weight: 600;
}

.app-header-right {
	display: flex;
	align-items: center;
	gap: 8px;
}

.industry-select {
	width: 200px;
}

.user-name {
	color: var(--el-text-color-secondary);
}

.app-main {
	max-width: 1200px;
	width: 100%;
	margin: 0 auto;
}
</style>
