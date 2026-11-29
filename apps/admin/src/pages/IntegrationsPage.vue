<template>
	<div class="integrations-page">
		<el-alert
			v-if="!session.industries.length && session.hasToken"
			title="当前账号没有行业数据范围"
			type="warning"
			show-icon
			:closable="false"
		/>

		<!-- 平台卡片 -->
		<el-card shadow="never">
			<template #header>平台接入</template>
			<div class="platform-grid">
				<div v-for="platform in platforms" :key="platform.platform" class="platform-card">
					<div class="platform-info">
						<div class="platform-name">{{ platform.name }}</div>
						<div class="platform-meta">
							<el-tag v-if="platform.enabled" type="success" size="small">已配置</el-tag>
							<el-tag v-else type="info" size="small">未配置凭证</el-tag>
							<span class="platform-limit">单帖 {{ platform.maxChars }} 字符</span>
						</div>
					</div>
					<el-button type="primary" size="small" :disabled="!platform.enabled || !canBind" @click="startBind(platform.platform)"
						>绑定账号</el-button
					>
				</div>
				<el-empty v-if="!platforms.length" description="加载中…" :image-size="48" />
			</div>
			<div class="bind-hint">绑定需要先在顶部选择具体行业；平台凭证未配置时联系管理员配置 X_CLIENT_ID / X_CLIENT_SECRET。</div>
		</el-card>

		<!-- 已绑定账号 -->
		<el-card shadow="never">
			<template #header>已绑定账号{{ session.isPlatformLevel && !session.selectedIndustryId ? '（全部行业）' : '' }}</template>
			<el-table :data="integrations" v-loading="loading" empty-text="暂无绑定">
				<el-table-column label="平台" width="100">
					<template #default="{ row }">{{ platformName(row.platform) }}</template>
				</el-table-column>
				<el-table-column label="账号" min-width="200">
					<template #default="{ row }">
						<div class="account-cell">
							<el-avatar v-if="row.platformAccountAvatar" :src="row.platformAccountAvatar" :size="24" />
							<span>{{ row.platformAccountName ?? row.platformAccountId }}</span>
						</div>
					</template>
				</el-table-column>
				<el-table-column label="行业" width="140">
					<template #default="{ row }">{{ industryName(row.industryId) }}</template>
				</el-table-column>
				<el-table-column label="状态" width="110">
					<template #default="{ row }">
						<el-tag :type="statusTagType(row.status)" size="small">{{ statusLabel(row.status) }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="令牌到期" width="170">
					<template #default="{ row }">
						<span :class="{ 'token-warning': isExpiringSoon(row.tokenExpiresAt) }">
							{{ row.tokenExpiresAt ? formatTime(row.tokenExpiresAt) : '长期有效' }}
						</span>
					</template>
				</el-table-column>
				<el-table-column label="操作" width="160" fixed="right">
					<template #default="{ row }">
						<el-button size="small" @click="onRefresh(row.id as string)">刷新令牌</el-button>
						<el-button size="small" type="danger" plain @click="onUnbind(row as IntegrationData)">解绑</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>
	</div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { IntegrationData, PlatformId, PlatformInfo } from '@postix/shared';
import { useSessionStore } from '../stores/session';
import { authorizeIntegration, deleteIntegration, fetchIntegrations, fetchPlatforms, refreshIntegration } from '../api/integrations';
import { ApiRequestError } from '../api/client';

const session = useSessionStore();
const platforms = ref<PlatformInfo[]>([]);
const integrations = ref<IntegrationData[]>([]);
const loading = ref(false);

const canBind = computed(() => Boolean(session.selectedIndustryId) || session.industries.length === 1);

function platformName(platform: string): string {
	return platforms.value.find((item) => item.platform === platform)?.name ?? platform;
}

function industryName(industryId: string): string {
	return session.industries.find((industry) => industry.id === industryId)?.name ?? industryId;
}

function statusTagType(status: string): 'success' | 'info' | 'warning' | 'danger' {
	if (status === 'active') return 'success';
	if (status === 'expired') return 'warning';
	if (status === 'error') return 'danger';
	return 'info';
}

function statusLabel(status: string): string {
	return { active: '正常', expired: '已过期', revoked: '已解绑', error: '异常' }[status] ?? status;
}

function isExpiringSoon(expiresAt: string | null): boolean {
	if (!expiresAt) return false;
	return new Date(expiresAt).getTime() - Date.now() < 24 * 3600 * 1000;
}

function formatTime(value: string): string {
	return new Date(value).toLocaleString();
}

async function load(): Promise<void> {
	loading.value = true;
	try {
		const [platformList, integrationList] = await Promise.all([fetchPlatforms(), fetchIntegrations()]);
		platforms.value = platformList;
		integrations.value = integrationList;
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '加载失败');
	} finally {
		loading.value = false;
	}
}

async function startBind(platform: PlatformId): Promise<void> {
	try {
		const result = await authorizeIntegration(platform);
		window.location.href = result.authorizeUrl; // 跳转平台授权页（state 在 KV，回调换绑）
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '发起绑定失败');
	}
}

async function onRefresh(id: string): Promise<void> {
	try {
		await refreshIntegration(id);
		ElMessage.success('令牌已刷新');
		await load();
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '刷新失败');
	}
}

async function onUnbind(integration: IntegrationData): Promise<void> {
	try {
		await ElMessageBox.confirm(
			`确认解绑 ${platformName(integration.platform)} 账号「${integration.platformAccountName ?? integration.platformAccountId}」？已排队的帖子将发布失败。`,
			'解绑账号',
			{ confirmButtonText: '解绑', cancelButtonText: '取消', type: 'warning' },
		);
	} catch {
		return;
	}

	try {
		await deleteIntegration(integration.id);
		ElMessage.success('已解绑');
		await load();
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '解绑失败');
	}
}

onMounted(() => void load());
</script>

<style scoped>
.integrations-page {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.platform-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
	gap: 12px;
}

.platform-card {
	display: flex;
	align-items: center;
	justify-content: space-between;
	border: 1px solid var(--el-border-color-light);
	border-radius: 8px;
	padding: 12px 16px;
}

.platform-name {
	font-weight: 600;
}

.platform-meta {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-top: 6px;
}

.platform-limit {
	color: var(--el-text-color-secondary);
	font-size: 12px;
}

.bind-hint {
	margin-top: 12px;
	color: var(--el-text-color-secondary);
	font-size: 12px;
}

.account-cell {
	display: flex;
	align-items: center;
	gap: 8px;
}

.token-warning {
	color: var(--el-color-warning);
}
</style>
