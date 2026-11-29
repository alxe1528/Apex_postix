<template>
	<div class="audit-page">
		<el-card shadow="never">
			<template #header>
				<div class="audit-header">
					<span>审计日志</span>
					<el-select v-model="actionFilter" clearable placeholder="按操作筛选" size="small" class="action-select" @change="onFilterChange">
						<el-option v-for="action in actions" :key="action" :value="action" :label="action" />
					</el-select>
				</div>
			</template>

			<el-table :data="logs" v-loading="loading" empty-text="暂无审计记录">
				<el-table-column label="时间" width="170">
					<template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
				</el-table-column>
				<el-table-column label="操作" width="160">
					<template #default="{ row }">
						<el-tag :type="actionTag(row.action)" size="small">{{ row.action }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="对象" width="120">
					<template #default="{ row }">{{ row.entityType }}</template>
				</el-table-column>
				<el-table-column label="对象 ID" min-width="200">
					<template #default="{ row }">
						<span class="entity-id" :title="row.entityId">{{ shortId(row.entityId) }}</span>
					</template>
				</el-table-column>
				<el-table-column label="详情" min-width="220">
					<template #default="{ row }">
						<el-tooltip v-if="row.afterJson" placement="top" :content="row.afterJson">
							<span class="detail-text">{{ shortId(row.afterJson, 60) }}</span>
						</el-tooltip>
						<span v-else>—</span>
					</template>
				</el-table-column>
				<el-table-column label="traceId" width="130">
					<template #default="{ row }">
						<span class="entity-id" :title="row.traceId ?? ''">{{ row.traceId ? shortId(row.traceId) : '—' }}</span>
					</template>
				</el-table-column>
			</el-table>

			<div class="pagination-row">
				<el-pagination
					layout="total, prev, pager, next"
					:total="total"
					:page-size="pageSize"
					:current-page="page"
					@current-change="onPageChange"
				/>
			</div>
		</el-card>
	</div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import type { AuditLogItemData } from '@postix/shared';
import { fetchAuditLogs } from '../api/audit';
import { ApiRequestError } from '../api/client';

const logs = ref<AuditLogItemData[]>([]);
const actions = ref<string[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const actionFilter = ref<string | null>(null);
const loading = ref(false);

function actionTag(action: string): 'success' | 'warning' | 'danger' | 'info' {
	if (action === 'publish.success') return 'success';
	if (action === 'publish.fail') return 'danger';
	if (action.startsWith('post.') || action.startsWith('media.')) return 'warning';
	return 'info';
}

function formatTime(value: string): string {
	return new Date(value).toLocaleString();
}

function shortId(value: string, length = 18): string {
	return value.length > length ? `${value.slice(0, length)}…` : value;
}

async function load(): Promise<void> {
	loading.value = true;
	try {
		const result = await fetchAuditLogs({ action: actionFilter.value ?? undefined, page: page.value, pageSize });
		logs.value = result.items;
		total.value = result.total;
		actions.value = result.actions;
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '加载失败');
	} finally {
		loading.value = false;
	}
}

function onFilterChange(): void {
	page.value = 1;
	void load();
}

function onPageChange(next: number): void {
	page.value = next;
	void load();
}

onMounted(() => void load());
</script>

<style scoped>
.audit-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.action-select {
	width: 240px;
}

.entity-id {
	font-family: monospace;
	font-size: 12px;
}

.detail-text {
	color: var(--el-text-color-secondary);
	font-size: 12px;
	cursor: help;
}

.pagination-row {
	margin-top: 12px;
	display: flex;
	justify-content: flex-end;
}
</style>
