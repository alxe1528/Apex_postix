<template>
	<div class="post-edit-page">
		<el-card shadow="never">
			<template #header>{{ isEdit ? '编辑帖子' : '新建帖子' }}</template>

			<el-form label-position="top" @submit.prevent="onSubmit">
				<el-form-item label="基础文案（未设置独立文案的平台使用；按所选平台最严格限制计数）">
					<el-input v-model="content" type="textarea" :rows="6" :maxlength="maxChars" show-word-limit placeholder="输入帖子内容…" />
					<div v-if="!maxChars" class="form-hint">先选择发布目标后按平台限制计数。</div>
					<div v-else class="form-hint">当前最严限制：{{ maxChars }} 字符（{{ maxCharsPlatform }}）。</div>
				</el-form-item>

				<el-form-item label="发布目标（可多选）">
					<el-table
						ref="targetTableRef"
						:data="activeIntegrations"
						:max-height="240"
						empty-text="当前行业暂无已绑定账号（先到「平台账号」页绑定）"
						@selection-change="onSelectionChange"
					>
						<el-table-column type="selection" width="44" />
						<el-table-column label="平台" prop="platform" width="100">
							<template #default="{ row }">{{ platformName(row.platform) }}</template>
						</el-table-column>
						<el-table-column label="账号" min-width="160">
							<template #default="{ row }">{{ row.platformAccountName ?? row.platformAccountId }}</template>
						</el-table-column>
						<el-table-column label="单帖限制" width="110">
							<template #default="{ row }">{{ platformLimit(row.platform) }} 字符</template>
						</el-table-column>
						<el-table-column label="令牌到期" width="170">
							<template #default="{ row }">{{ row.tokenExpiresAt ? new Date(row.tokenExpiresAt).toLocaleString() : '长期有效' }}</template>
						</el-table-column>
					</el-table>
				</el-form-item>

				<!-- 按平台独立文案（M3）：每个已选目标一张卡 -->
				<el-form-item v-if="selectedIntegrations.length" label="按平台独立文案（可选，Reddit 标题取文案第一行）">
					<div class="override-list">
						<el-card v-for="item in selectedIntegrations" :key="item.id" shadow="never" class="override-card">
							<template #header>
								<div class="override-header">
									<span>{{ platformName(item.platform) }} · {{ item.platformAccountName ?? item.platformAccountId }}</span>
									<el-tag v-if="item.platform === 'reddit'" size="small" type="warning">需版块</el-tag>
								</div>
							</template>
							<el-input
								v-model="overrides[item.id]"
								type="textarea"
								:rows="3"
								:maxlength="platformLimit(item.platform)"
								show-word-limit
								:placeholder="`留空使用基础文案；此平台最长 ${platformLimit(item.platform)} 字符`"
							/>
							<div class="media-select-row">
								<el-select
									v-model="mediaSelections[item.id]"
									multiple
									clearable
									:loading="mediaLoading"
									placeholder="选择附件（可选，从媒体库）"
									class="media-select"
									:multiple-limit="platformMediaLimit(item.platform)"
								>
									<el-option v-for="media in mediaOptions" :key="media.id" :value="media.id" :label="media.filename" />
								</el-select>
								<span class="media-count-hint">最多 {{ platformMediaLimit(item.platform) }} 个</span>
							</div>
							<el-input
								v-if="item.platform === 'reddit'"
								v-model="subreddits[item.id]"
								class="subreddit-input"
								placeholder="版块名，如：test（不带 r/ 前缀）"
							>
								<template #prepend>r/</template>
							</el-input>
						</el-card>
					</div>
				</el-form-item>

				<el-form-item label="发布时间（本地时区，存储为 UTC）">
					<div class="time-row">
						<el-date-picker
							v-model="publishAtLocal"
							type="datetime"
							placeholder="选择发布时间"
							:disabled-date="(date: Date) => date.getTime() < Date.now() - 60_000"
						/>
						<el-button @click="publishNow">立即发布（下一分钟内执行）</el-button>
						<el-button v-if="publishAtLocal" text type="info" @click="publishAtLocal = null">存为草稿</el-button>
					</div>
				</el-form-item>

				<div class="actions">
					<el-button type="primary" :loading="submitting" :disabled="!canSubmit" @click="onSubmit">
						{{ isEdit ? '保存修改' : publishAtLocal ? '安排发布' : '保存草稿' }}
					</el-button>
					<el-button @click="$router.back()">返回</el-button>
				</div>
			</el-form>
		</el-card>
	</div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type { IntegrationData, MediaListItemData, PlatformInfo, PostTargetInput } from '@postix/shared';
import { fetchIntegrations, fetchPlatforms } from '../api/integrations';
import { fetchMediaList } from '../api/media';
import { createPost, fetchPost, updatePost } from '../api/posts';
import { ApiRequestError } from '../api/client';
import { useSessionStore } from '../stores/session';

const route = useRoute();
const router = useRouter();
const session = useSessionStore();

const isEdit = computed(() => route.params.id !== undefined);
const postId = computed(() => (isEdit.value ? String(route.params.id) : null));

const content = ref('');
const publishAtLocal = ref<Date | null>(null);
const integrations = ref<IntegrationData[]>([]);
const platforms = ref<PlatformInfo[]>([]);
const submitting = ref(false);
const targetTableRef = ref();

/** 已选目标（selection 顺序）与逐目标的 override / subreddit / 媒体选择输入 */
const selectedIntegrations = ref<IntegrationData[]>([]);
const overrides = ref<Record<string, string>>({});
const subreddits = ref<Record<string, string>>({});
const mediaSelections = ref<Record<string, string[]>>({});
const mediaOptions = ref<MediaListItemData[]>([]);
const mediaLoading = ref(false);

const activeIntegrations = computed(() => integrations.value.filter((item) => item.status === 'active'));

/** 基础文案按所选平台最严格限制计数（有 override 的平台其实不受此限，提交时服务端按目标分别校验） */
const maxChars = computed(() => {
	if (!selectedIntegrations.value.length) {
		return undefined;
	}
	return Math.min(...selectedIntegrations.value.map((item) => platformLimit(item.platform)));
});

const maxCharsPlatform = computed(() => {
	if (!selectedIntegrations.value.length) {
		return '';
	}
	const strictest = selectedIntegrations.value.reduce((min, item) =>
		platformLimit(item.platform) < platformLimit(min.platform) ? item : min,
	);
	return platformName(strictest.platform);
});

const canSubmit = computed(() => {
	const base = content.value.trim().length > 0 && selectedIntegrations.value.length > 0;
	if (!base) {
		return false;
	}
	// Reddit 目标必须填版块
	return selectedIntegrations.value.every((item) => item.platform !== 'reddit' || Boolean(subreddits.value[item.id]?.trim()));
});

function platformName(platform: string): string {
	return platforms.value.find((item) => item.platform === platform)?.name ?? platform;
}

function platformLimit(platform: string): number {
	return platforms.value.find((item) => item.platform === platform)?.maxChars ?? 280;
}

function platformMediaLimit(platform: string): number {
	return platforms.value.find((item) => item.platform === platform)?.maxMedia ?? 4;
}

function onSelectionChange(rows: IntegrationData[]): void {
	selectedIntegrations.value = rows;
}

function publishNow(): void {
	publishAtLocal.value = new Date();
}

function toUtcIso(local: Date | null): string | null {
	return local ? local.toISOString() : null;
}

function buildTargets(): PostTargetInput[] {
	return selectedIntegrations.value.map((item) => ({
		integrationId: item.id,
		contentOverride: overrides.value[item.id]?.trim() || undefined,
		options: item.platform === 'reddit' ? { subreddit: subreddits.value[item.id]?.trim().replace(/^r\//i, '') || undefined } : undefined,
		mediaIds: mediaSelections.value[item.id]?.length ? mediaSelections.value[item.id] : undefined,
	}));
}

async function onSubmit(): Promise<void> {
	if (!canSubmit.value || submitting.value) {
		return;
	}

	submitting.value = true;
	try {
		const payload = {
			content: content.value.trim(),
			publishAt: toUtcIso(publishAtLocal.value),
			targets: buildTargets(),
		};

		if (postId.value) {
			await updatePost(postId.value, payload);
			ElMessage.success('帖子已更新');
			void router.push(`/posts/${postId.value}`);
		} else {
			const result = await createPost(payload);
			ElMessage.success(payload.publishAt ? '已安排发布' : '草稿已保存');
			void router.push(`/posts/${result.id}`);
		}
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '保存失败');
	} finally {
		submitting.value = false;
	}
}

onMounted(async () => {
	try {
		const [integrationList, platformList, mediaList] = await Promise.all([
			fetchIntegrations(),
			fetchPlatforms(),
			fetchMediaList({ pageSize: 100 }),
		]);
		// 只展示当前行业（或单行业自动解析）的绑定
		const effectiveIndustry = session.selectedIndustryId ?? (session.industries.length === 1 ? session.industries[0]?.id : null);
		integrations.value = effectiveIndustry ? integrationList.filter((item) => item.industryId === effectiveIndustry) : integrationList;
		mediaOptions.value = effectiveIndustry ? mediaList.items.filter((item) => item.industryId === effectiveIndustry) : mediaList.items;
		platforms.value = platformList;

		// 编辑模式：回填（选择态在 nextTick 后由表格组件恢复）
		if (postId.value) {
			const post = await fetchPost(postId.value);
			content.value = post.content;
			publishAtLocal.value = post.publishAt ? new Date(post.publishAt) : null;

			const pendingTargets = post.targets.filter((target) => target.status === 'pending');
			selectedIntegrations.value = pendingTargets
				.map((target) => integrations.value.find((item) => item.id === target.integrationId))
				.filter((item): item is IntegrationData => Boolean(item));
			for (const target of pendingTargets) {
				if (target.contentOverride) {
					overrides.value[target.integrationId] = target.contentOverride;
				}
				if (target.subreddit) {
					subreddits.value[target.integrationId] = target.subreddit;
				}
				if (target.mediaIds.length > 0) {
					mediaSelections.value[target.integrationId] = target.mediaIds;
				}
			}

			// 表格勾选恢复
			requestAnimationFrame(() => {
				for (const item of selectedIntegrations.value) {
					targetTableRef.value?.toggleRowSelection(item, true);
				}
			});
		}
	} catch (error) {
		ElMessage.error(error instanceof ApiRequestError ? error.message : '加载失败');
	}
});
</script>

<style scoped>
.form-hint {
	color: var(--el-text-color-secondary);
	font-size: 12px;
	margin-top: 4px;
}

.override-list {
	display: flex;
	flex-direction: column;
	gap: 12px;
	width: 100%;
}

.override-card :deep(.el-card__body) {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.override-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.subreddit-input {
	max-width: 320px;
}

.media-select-row {
	display: flex;
	align-items: center;
	gap: 8px;
}

.media-select {
	flex: 1;
}

.media-count-hint {
	color: var(--el-text-color-secondary);
	font-size: 12px;
	white-space: nowrap;
}

.time-row {
	display: flex;
	align-items: center;
	gap: 8px;
}

.actions {
	display: flex;
	gap: 8px;
}
</style>
