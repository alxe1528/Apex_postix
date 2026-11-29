<template>
	<div class="post-detail-page">
		<el-card v-if="post" shadow="never">
			<template #header>
				<div class="detail-header">
					<div>
						<el-tag :type="statusTag(post.status)" size="small">{{ statusLabel(post.status) }}</el-tag>
						<span class="detail-time">{{ post.publishAt ? `计划 ${formatTime(post.publishAt)} 发布` : '草稿' }}</span>
					</div>
					<div class="detail-actions">
						<el-button v-if="editable" size="small" @click="$router.push(`/posts/${post.id}/edit`)">编辑</el-button>
						<el-button v-if="cancellable" size="small" type="warning" plain @click="onCancel">取消发布</el-button>
						<el-button v-if="hasFailed" size="small" type="primary" @click="onRetryAll">重发全部失败</el-button>
						<el-button v-if="deletable" size="small" type="danger" plain @click="onDelete">删除</el-button>
					</div>
				</div>
			</template>

			<p class="post-content">{{ post.content }}</p>

			<el-table :data="post.targets" empty-text="无发布目标">
				<el-table-column label="平台" width="100">
					<template #default="{ row }">{{ row.platform }}</template>
				</el-table-column>
				<el-table-column label="账号" min-width="150">
					<template #default="{ row }">
						<div>{{ row.integrationName ?? row.integrationId }}</div>
						<div v-if="row.subreddit" class="subreddit-line">r/{{ row.subreddit }}</div>
					</template>
				</el-table-column>
				<el-table-column label="独立文案" width="90">
					<template #default="{ row }">
						<el-tooltip v-if="row.contentOverride" placement="top" :content="row.contentOverride">
							<el-tag size="small" type="info">已覆盖</el-tag>
						</el-tooltip>
						<span v-else>—</span>
					</template>
				</el-table-column>
				<el-table-column label="附件" width="60">
					<template #default="{ row }">{{ row.mediaIds.length > 0 ? row.mediaIds.length : '—' }}</template>
				</el-table-column>
				<el-table-column label="状态" width="100">
					<template #default="{ row }">
						<el-tag :type="targetTag(row.status)" size="small">{{ targetLabel(row.status) }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="尝试" width="70">
					<template #default="{ row }">{{ row.attemptCount }}/{{ row.maxAttempts }}</template>
				</el-table-column>
				<el-table-column label="下次尝试 / 发布时间" width="170">
					<template #default="{ row }">{{
						row.publishedAt ? formatTime(row.publishedAt) : row.nextAttemptAt ? formatTime(row.nextAttemptAt) : '—'
					}}</template>
				</el-table-column>
				<el-table-column label="结果 / 错误" min-width="220">
					<template #default="{ row }">
						<a v-if="row.publishedUrl" :href="row.publishedUrl" target="_blank" rel="noopener" class="published-link">查看已发布内容 ↗</a>
						<template v-else-if="row.lastErrorMessage">
							<el-tooltip :content="row.lastErrorMessage" placement="top">
								<span class="error-text">
									{{ row.lastErrorCode }}{{ row.needsReview ? '（需人工确认）' : '' }}：{{ row.lastErrorMessage.slice(0, 60) }}…
								</span>
							</el-tooltip>
						</template>
						<span v-else>—</span>
					</template>
				</el-table-column>
				<el-table-column label="操作" width="90" fixed="right">
					<template #default="{ row }">
						<el-button v-if="row.status === 'failed'" size="small" type="primary" link @click="onRetryTarget(row.id)">重发</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>

		<el-skeleton v-else :rows="6" animated />
	</div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { PostData } from '@postix/shared';
import { cancelPost, deletePost, fetchPost, retryPost } from '../api/posts';
import { ApiRequestError } from '../api/client';

const route = useRoute();
const router = useRouter();
const post = ref<PostData | null>(null);

const editable = computed(() => {
	if (!post.value) return false;
	const statuses = ['draft', 'scheduled'];
	return (
		statuses.includes(post.value.status) &&
		post.value.targets.every((target) => target.status === 'pending' || post.value?.status === 'draft')
	);
});

const cancellable = computed(() => post.value && ['scheduled', 'publishing'].includes(post.value.status));
const hasFailed = computed(() => post.value?.targets.some((target) => target.status === 'failed') ?? false);
const deletable = computed(() => post.value && ['draft', 'published', 'partial', 'failed', 'cancelled'].includes(post.value.status));

function statusLabel(status: string): string {
	return (
		{
			draft: '草稿',
			scheduled: '待发布',
			publishing: '发布中',
			published: '已发布',
			partial: '部分成功',
			failed: '失败',
			cancelled: '已取消',
		}[status] ?? status
	);
}

function statusTag(status: string): 'info' | 'warning' | 'success' | 'danger' {
	if (status === 'published') return 'success';
	if (status === 'failed') return 'danger';
	if (['scheduled', 'publishing', 'partial'].includes(status)) return 'warning';
	return 'info';
}

function targetLabel(status: string): string {
	return { pending: '排队中', publishing: '发布中', published: '已发布', failed: '失败', cancelled: '已取消' }[status] ?? status;
}

function targetTag(status: string): 'info' | 'warning' | 'success' | 'danger' {
	if (status === 'published') return 'success';
	if (status === 'failed') return 'danger';
	if (['pending', 'publishing'].includes(status)) return 'warning';
	return 'info';
}

function formatTime(value: string): string {
	return new Date(value).toLocaleString();
}

async function load(): Promise<void> {
	try {
		post.value = await fetchPost(String(route.params.id));
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '加载失败');
	}
}

async function onCancel(): Promise<void> {
	try {
		await ElMessageBox.confirm('确认取消发布该帖子？已成功发布的平台内容不受影响。', '取消发布', { type: 'warning' });
	} catch {
		return;
	}
	try {
		await cancelPost(String(route.params.id));
		ElMessage.success('已取消');
		await load();
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '取消失败');
	}
}

async function onRetryAll(): Promise<void> {
	try {
		await retryPost(String(route.params.id));
		ElMessage.success('失败目标已重新入队（下一分钟内执行）');
		await load();
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '重发失败');
	}
}

async function onRetryTarget(targetId: string): Promise<void> {
	try {
		await retryPost(String(route.params.id), targetId);
		ElMessage.success('已重新入队');
		await load();
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '重发失败');
	}
}

async function onDelete(): Promise<void> {
	try {
		await ElMessageBox.confirm('确认删除该帖子？删除后不可恢复（软删除保留审计）。', '删除帖子', { type: 'warning' });
	} catch {
		return;
	}
	try {
		await deletePost(String(route.params.id));
		ElMessage.success('已删除');
		void router.push('/posts');
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '删除失败');
	}
}

onMounted(() => void load());
</script>

<style scoped>
.detail-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.detail-time {
	margin-left: 8px;
	color: var(--el-text-color-secondary);
}

.detail-actions {
	display: flex;
	gap: 8px;
}

.post-content {
	white-space: pre-wrap;
	margin: 0 0 16px;
	line-height: 1.7;
}

.published-link {
	color: var(--el-color-primary);
}

.error-text {
	color: var(--el-color-danger);
	font-size: 12px;
	cursor: help;
}

.subreddit-line {
	color: var(--el-text-color-secondary);
	font-size: 12px;
}
</style>
