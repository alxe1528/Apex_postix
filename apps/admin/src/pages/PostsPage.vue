<template>
	<div class="posts-page">
		<el-card shadow="never">
			<template #header>
				<div class="posts-header">
					<el-radio-group v-model="statusFilter" size="small" @change="onFilterChange">
						<el-radio-button value="all">全部</el-radio-button>
						<el-radio-button value="draft">草稿</el-radio-button>
						<el-radio-button value="scheduled">待发布</el-radio-button>
						<el-radio-button value="publishing">发布中</el-radio-button>
						<el-radio-button value="published">已发布</el-radio-button>
						<el-radio-button value="failed">失败</el-radio-button>
						<el-radio-button value="cancelled">已取消</el-radio-button>
					</el-radio-group>
					<el-button type="primary" @click="$router.push('/posts/new')">新建帖子</el-button>
				</div>
			</template>

			<el-table :data="posts" v-loading="loading" empty-text="暂无帖子" @row-click="openDetail">
				<el-table-column label="内容" min-width="280">
					<template #default="{ row }">{{ row.content }}</template>
				</el-table-column>
				<el-table-column label="发布时间" width="170">
					<template #default="{ row }">{{ row.publishAt ? formatTime(row.publishAt) : '—（草稿）' }}</template>
				</el-table-column>
				<el-table-column label="状态" width="100">
					<template #default="{ row }">
						<el-tag :type="postStatusTag(row.status)" size="small">{{ postStatusLabel(row.status) }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="目标" width="90">
					<template #default="{ row }">
						<span>{{ row.publishedCount }}/{{ row.targetCount }}</span>
						<el-tag v-if="row.failedCount > 0" type="danger" size="small" class="failed-tag">{{ row.failedCount }} 失败</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="创建时间" width="170">
					<template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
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
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type { PostListItemData, PostStatus } from '@postix/shared';
import { fetchPosts } from '../api/posts';
import { ApiRequestError } from '../api/client';

const router = useRouter();
const posts = ref<PostListItemData[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const statusFilter = ref<PostStatus | 'all'>('all');
const loading = ref(false);

function postStatusLabel(status: string): string {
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

function postStatusTag(status: string): 'info' | 'warning' | 'success' | 'danger' {
	if (status === 'published') return 'success';
	if (status === 'failed') return 'danger';
	if (status === 'scheduled' || status === 'publishing') return 'warning';
	if (status === 'partial') return 'warning';
	return 'info';
}

function formatTime(value: string): string {
	return new Date(value).toLocaleString();
}

async function load(): Promise<void> {
	loading.value = true;
	try {
		const result = await fetchPosts({ status: statusFilter.value, page: page.value, pageSize });
		posts.value = result.items;
		total.value = result.total;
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

function openDetail(row: PostListItemData): void {
	void router.push(`/posts/${row.id}`);
}

onMounted(() => void load());
</script>

<style scoped>
.posts-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.pagination-row {
	margin-top: 12px;
	display: flex;
	justify-content: flex-end;
}

.failed-tag {
	margin-left: 4px;
}

:deep(.el-table__row) {
	cursor: pointer;
}
</style>
