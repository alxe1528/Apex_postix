<template>
	<div class="media-page">
		<!-- 用量统计卡（§8.3：常驻顶部，>80% 黄 >95% 红） -->
		<el-card shadow="never">
			<template #header>
				<div class="stats-header">
					<span>存储用量</span>
					<el-button size="small" type="primary" plain @click="openCleanup">一键清理未引用</el-button>
				</div>
			</template>
			<template v-if="stats">
				<div class="stats-row">
					<span>{{ formatBytes(stats.totalBytes) }} · {{ stats.fileCount }} 个文件</span>
					<span v-if="stats.quotaBytes" class="quota-text">配额 {{ formatBytes(stats.quotaBytes) }}</span>
				</div>
				<el-progress
					v-if="stats.quotaBytes"
					:percentage="Math.min(100, Math.round((stats.totalBytes / stats.quotaBytes) * 100))"
					:status="quotaStatus"
					:stroke-width="10"
				/>
			</template>
			<el-skeleton v-else :rows="1" animated />
		</el-card>

		<!-- 上传区 -->
		<el-card shadow="never">
			<template #header>上传文件（单文件 ≤ 50MB，image/* 或 video/*）</template>
			<el-upload drag multiple :show-file-list="false" :before-upload="() => false" @change="onFilesSelected">
				<div class="upload-hint">
					<el-icon size="28"><UploadFilled /></el-icon>
					<div>拖拽文件到此处，或点击选择</div>
				</div>
			</el-upload>
			<div v-if="uploading.length" class="upload-list">
				<div v-for="item in uploading" :key="item.name" class="upload-item">
					<span class="upload-name">{{ item.name }}</span>
					<el-progress :percentage="item.percent" :status="item.error ? 'exception' : undefined" class="upload-progress" />
					<span v-if="item.error" class="upload-error">{{ item.error }}</span>
				</div>
			</div>
		</el-card>

		<!-- 媒体网格 -->
		<el-card shadow="never">
			<template #header>
				<div class="grid-header">
					<el-radio-group v-model="usageFilter" size="small" @change="onFilterChange">
						<el-radio-button value="all">全部</el-radio-button>
						<el-radio-button value="unused">未引用</el-radio-button>
					</el-radio-group>
					<div class="grid-actions">
						<el-button size="small" :disabled="!selected.length" @click="onBatchDelete">
							删除选中（{{ selected.length }}，将释放 {{ formatBytes(selectedBytes) }}）
						</el-button>
						<el-button size="small" @click="load">刷新</el-button>
					</div>
				</div>
			</template>

			<div v-loading="loading">
				<div v-if="items.length" class="media-grid">
					<div
						v-for="item in items"
						:key="item.id"
						class="media-cell"
						:class="{ selected: selected.includes(item.id) }"
						@click="toggleSelect(item)"
					>
						<div class="media-preview">
							<img v-if="item.isImage" :src="item.url" :alt="item.filename" loading="lazy" />
							<el-icon v-else size="32"><VideoPlay /></el-icon>
						</div>
						<div class="media-meta">
							<div class="media-name" :title="item.filename">{{ item.filename }}</div>
							<div class="media-sub">{{ formatBytes(item.sizeBytes) }} · {{ new Date(item.createdAt).toLocaleDateString() }}</div>
							<el-tag v-if="item.blockedByActivePost" size="small" type="warning">发布引用中</el-tag>
							<el-tag v-else-if="item.referencedByDraftOnly" size="small" type="info">草稿引用</el-tag>
						</div>
						<el-icon v-if="selected.includes(item.id)" class="check-icon"><CircleCheckFilled /></el-icon>
					</div>
				</div>
				<el-empty v-else description="暂无媒体文件" :image-size="64" />
			</div>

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

		<!-- 一键清理对话框 -->
		<el-dialog v-model="cleanupVisible" title="清理未引用媒体" width="min(480px, 100%)">
			<template v-if="cleanupEstimate">
				<p>
					将删除 <b>{{ cleanupEstimate.count }}</b> 个未被任何帖子引用的文件，释放
					<b>{{ formatBytes(cleanupEstimate.totalBytes) }}</b> 空间（R2 空间即刻释放）。
				</p>
				<el-alert type="info" show-icon :closable="false" title="仅清理未被草稿/待发布/发布中引用的文件；已发布帖子的平台内容不受影响。" />
			</template>
			<template #footer>
				<el-button @click="cleanupVisible = false">取消</el-button>
				<el-button type="danger" :loading="cleanupRunning" :disabled="!cleanupEstimate?.count" @click="executeCleanup">确认清理</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { CircleCheckFilled, UploadFilled, VideoPlay } from '@element-plus/icons-vue';
import type { MediaListItemData, MediaStatsData } from '@postix/shared';
import { batchDeleteMedia, cleanupMedia, fetchMediaList, fetchMediaStats, uploadMedia } from '../api/media';
import { ApiRequestError } from '../api/client';

const stats = ref<MediaStatsData | null>(null);
const items = ref<MediaListItemData[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 30;
const usageFilter = ref<'all' | 'unused'>('all');
const loading = ref(false);
const selected = ref<string[]>([]);
const uploading = ref<{ name: string; percent: number; error?: string }[]>([]);

const cleanupVisible = ref(false);
const cleanupEstimate = ref<{ count: number; totalBytes: number } | null>(null);
const cleanupRunning = ref(false);

const selectedBytes = computed(() =>
	items.value.filter((item) => selected.value.includes(item.id)).reduce((sum, item) => sum + item.sizeBytes, 0),
);
const quotaStatus = computed(() => {
	if (!stats.value?.quotaBytes) return undefined;
	const ratio = stats.value.totalBytes / stats.value.quotaBytes;
	if (ratio >= 0.95) return 'exception';
	if (ratio >= 0.8) return 'warning';
	return undefined;
});

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function load(): Promise<void> {
	loading.value = true;
	try {
		const [list, statsData] = await Promise.all([
			fetchMediaList({ usage: usageFilter.value, page: page.value, pageSize }),
			fetchMediaStats(),
		]);
		items.value = list.items;
		total.value = list.total;
		stats.value = statsData;
		selected.value = selected.value.filter((id) => list.items.some((item) => item.id === id));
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

function toggleSelect(item: MediaListItemData): void {
	selected.value = selected.value.includes(item.id) ? selected.value.filter((id) => id !== item.id) : [...selected.value, item.id];
}

async function onFilesSelected(file: { raw?: File; name: string }): Promise<void> {
	const raw = file.raw;
	if (!raw) return;
	const entry = { name: raw.name, percent: 0 };
	uploading.value.push(entry);
	const current = uploading.value[uploading.value.length - 1]!;

	try {
		await uploadMedia(raw, (percent) => {
			current.percent = percent;
		});
		ElMessage.success(`${raw.name} 上传成功`);
		await load();
	} catch (error) {
		current.error = error instanceof Error ? error.message : '上传失败';
		ElMessage.error(`${raw.name} 上传失败：${current.error}`);
	} finally {
		setTimeout(() => {
			uploading.value = uploading.value.filter((item) => item !== current);
		}, 4000);
	}
}

async function onBatchDelete(): Promise<void> {
	const count = selected.value.length;
	try {
		await ElMessageBox.confirm(
			`确认删除选中的 ${count} 个文件？将释放 ${formatBytes(selectedBytes.value)} 空间（R2 即刻释放）。`,
			'批量删除',
			{
				confirmButtonText: '删除',
				type: 'warning',
			},
		);
	} catch {
		return;
	}

	try {
		const result = await batchDeleteMedia(selected.value);
		ElMessage.success(`已删除 ${result.deleted.length} 个文件，释放 ${formatBytes(result.deleted.reduce((s, i) => s + i.freedBytes, 0))}`);
		for (const blocked of result.blocked) {
			ElMessage.warning(`跳过：${blocked.reason}`);
		}
		selected.value = [];
		await load();
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '批量删除失败');
	}
}

async function openCleanup(): Promise<void> {
	try {
		const result = await cleanupMedia({});
		cleanupEstimate.value = result.estimate ?? null;
		cleanupVisible.value = true;
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '预估失败');
	}
}

async function executeCleanup(): Promise<void> {
	cleanupRunning.value = true;
	try {
		const result = await cleanupMedia({ confirm: true });
		ElMessage.success(`已清理 ${result.deleted ?? 0} 个文件，释放 ${formatBytes(result.freedBytes ?? 0)}`);
		cleanupVisible.value = false;
		await load();
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '清理失败');
	} finally {
		cleanupRunning.value = false;
	}
}

onMounted(() => void load());
</script>

<style scoped>
.media-page {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.stats-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.stats-row {
	display: flex;
	justify-content: space-between;
	margin-bottom: 8px;
	color: var(--el-text-color-secondary);
	font-size: 13px;
}

.upload-hint {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 8px;
	padding: 20px 0;
	color: var(--el-text-color-secondary);
}

.upload-list {
	margin-top: 12px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.upload-item {
	display: flex;
	align-items: center;
	gap: 12px;
}

.upload-name {
	width: 200px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	font-size: 13px;
}

.upload-progress {
	flex: 1;
}

.upload-error {
	color: var(--el-color-danger);
	font-size: 12px;
	max-width: 280px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.grid-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.grid-actions {
	display: flex;
	gap: 8px;
}

.media-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
	gap: 12px;
}

.media-cell {
	position: relative;
	border: 2px solid var(--el-border-color-light);
	border-radius: 8px;
	overflow: hidden;
	cursor: pointer;
	transition: border-color 0.15s;
}

.media-cell.selected {
	border-color: var(--el-color-primary);
}

.media-preview {
	height: 110px;
	display: flex;
	align-items: center;
	justify-content: center;
	background: var(--el-fill-color-light);
}

.media-preview img {
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.media-meta {
	padding: 8px 10px;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.media-name {
	font-size: 13px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.media-sub {
	color: var(--el-text-color-secondary);
	font-size: 12px;
}

.check-icon {
	position: absolute;
	top: 6px;
	right: 6px;
	color: var(--el-color-primary);
	background: var(--el-bg-color);
	border-radius: 50%;
}

.pagination-row {
	margin-top: 12px;
	display: flex;
	justify-content: flex-end;
}
</style>
