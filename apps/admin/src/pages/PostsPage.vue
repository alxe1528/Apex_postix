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
					<div class="header-actions">
						<el-radio-group v-model="viewMode" size="small">
							<el-radio-button value="list">列表</el-radio-button>
							<el-radio-button value="calendar">日历</el-radio-button>
						</el-radio-group>
						<el-button type="primary" @click="$router.push('/posts/new')">新建帖子</el-button>
					</div>
				</div>
			</template>

			<!-- 列表视图 -->
			<template v-if="viewMode === 'list'">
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
			</template>

			<!-- 日历视图：按 publish_at 分格（最近 100 条），点击进详情 -->
			<template v-else>
				<el-calendar v-model="calendarDate">
					<template #date-cell="{ data }">
						<div class="calendar-cell">
							<span>{{ Number(data.day.split('-')[2]) }}</span>
							<div v-for="post in postsByDate(data.day)" :key="post.id" class="calendar-post" @click="openDetail(post)">
								<span class="post-dot" :class="`dot-${post.status}`"></span>
								<span class="post-text" :title="post.content">{{ post.content }}</span>
							</div>
						</div>
					</template>
				</el-calendar>
				<div class="calendar-legend">
					<span><i class="post-dot dot-scheduled"></i>待发布</span>
					<span><i class="post-dot dot-published"></i>已发布</span>
					<span><i class="post-dot dot-failed"></i>失败/部分</span>
					<span><i class="post-dot dot-cancelled"></i>已取消</span>
					<span><i class="post-dot dot-draft"></i>草稿</span>
				</div>
			</template>
		</el-card>
	</div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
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
const viewMode = ref<'list' | 'calendar'>('list');
const calendarDate = ref(new Date());

/** 日历数据：切到日历时拉 100 条（按当前筛选），本地按日期分组。 */
const calendarPosts = ref<PostListItemData[]>([]);

async function loadCalendar(): Promise<void> {
	const result = await fetchPosts({ status: statusFilter.value, page: 1, pageSize: 100 });
	calendarPosts.value = result.items;
}

/** data.day = YYYY-MM-DD；帖子按 publish_at（草稿按 createdAt）的本地日期归组。 */
function postsByDate(day: string): PostListItemData[] {
	return calendarPosts.value.filter((post) => {
		const time = post.publishAt ?? post.createdAt;
		const local = new Date(time);
		const localDay = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
		return localDay === day;
	});
}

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
	if (viewMode.value === 'calendar') {
		void loadCalendar();
	}
}

function onPageChange(next: number): void {
	page.value = next;
	void load();
}

function openDetail(row: PostListItemData): void {
	void router.push(`/posts/${row.id}`);
}

watch(viewMode, () => {
	if (viewMode.value === 'calendar') {
		void loadCalendar();
	}
});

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

.header-actions {
	display: flex;
	align-items: center;
	gap: 12px;
}

.calendar-cell {
	height: 100%;
	display: flex;
	flex-direction: column;
	gap: 2px;
	overflow: hidden;
}

.calendar-post {
	display: flex;
	align-items: center;
	gap: 4px;
	font-size: 12px;
	cursor: pointer;
	overflow: hidden;
	white-space: nowrap;
}

.post-text {
	overflow: hidden;
	text-overflow: ellipsis;
}

.post-dot {
	display: inline-block;
	width: 8px;
	height: 8px;
	border-radius: 50%;
	flex-shrink: 0;
}

.dot-scheduled,
.dot-publishing {
	background: var(--el-color-warning);
}

.dot-published {
	background: var(--el-color-success);
}

.dot-failed,
.dot-partial {
	background: var(--el-color-danger);
}

.dot-cancelled {
	background: var(--el-text-color-placeholder);
}

.dot-draft {
	background: var(--el-color-info);
}

.calendar-legend {
	display: flex;
	gap: 16px;
	justify-content: flex-end;
	color: var(--el-text-color-secondary);
	font-size: 12px;
	margin-top: 8px;
}

.calendar-legend span {
	display: inline-flex;
	align-items: center;
	gap: 4px;
}
</style>
