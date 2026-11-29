<template>
	<div class="post-edit-page">
		<el-card shadow="never">
			<template #header>{{ isEdit ? '编辑帖子' : '新建帖子' }}</template>

			<el-form label-position="top" @submit.prevent="onSubmit">
				<el-form-item label="内容（按所选平台最严格限制计数）">
					<el-input v-model="content" type="textarea" :rows="6" :maxlength="maxChars" show-word-limit placeholder="输入帖子内容…" />
					<div v-if="!maxChars" class="form-hint">先选择发布目标后按平台限制计数。</div>
				</el-form-item>

				<el-form-item label="发布目标（可多选）">
					<div class="target-select">
						<el-table
							:data="activeIntegrations"
							:max-height="240"
							empty-text="当前行业暂无已绑定账号（先到「平台账号」页绑定）"
							@selection-change="onSelectionChange"
						>
							<el-table-column type="selection" width="44" />
							<el-table-column label="平台" prop="platform" width="90">
								<template #default="{ row }">{{ platformName(row.platform) }}</template>
							</el-table-column>
							<el-table-column label="账号" min-width="180">
								<template #default="{ row }">{{ row.platformAccountName ?? row.platformAccountId }}</template>
							</el-table-column>
							<el-table-column label="令牌到期" width="170">
								<template #default="{ row }">{{
									row.tokenExpiresAt ? new Date(row.tokenExpiresAt).toLocaleString() : '长期有效'
								}}</template>
							</el-table-column>
						</el-table>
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
import type { IntegrationData, PlatformInfo } from '@postix/shared';
import { fetchIntegrations, fetchPlatforms } from '../api/integrations';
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
const selectedIntegrationIds = ref<string[]>([]);
const integrations = ref<IntegrationData[]>([]);
const platforms = ref<PlatformInfo[]>([]);
const submitting = ref(false);

const activeIntegrations = computed(() => integrations.value.filter((item) => item.status === 'active'));

/** 所选目标中最严格的字数限制 */
const maxChars = computed(() => {
	const selected = activeIntegrations.value.filter((item) => selectedIntegrationIds.value.includes(item.id));
	if (!selected.length) {
		return undefined;
	}
	return Math.min(...selected.map((item) => platforms.value.find((platform) => platform.platform === item.platform)?.maxChars ?? 280));
});

const canSubmit = computed(() => content.value.trim().length > 0 && selectedIntegrationIds.value.length > 0);

function platformName(platform: string): string {
	return platforms.value.find((item) => item.platform === platform)?.name ?? platform;
}

function onSelectionChange(rows: IntegrationData[]): void {
	selectedIntegrationIds.value = rows.map((row) => row.id);
}

function publishNow(): void {
	publishAtLocal.value = new Date();
}

function toUtcIso(local: Date | null): string | null {
	return local ? local.toISOString() : null;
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
			targets: selectedIntegrationIds.value.map((integrationId) => ({ integrationId })),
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
		const [integrationList, platformList] = await Promise.all([fetchIntegrations(), fetchPlatforms()]);
		// 只展示当前行业（或单行业自动解析）的绑定
		const effectiveIndustry = session.selectedIndustryId ?? (session.industries.length === 1 ? session.industries[0]?.id : null);
		integrations.value = effectiveIndustry ? integrationList.filter((item) => item.industryId === effectiveIndustry) : integrationList;
		platforms.value = platformList;

		// 编辑模式：回填
		if (postId.value) {
			const post = await fetchPost(postId.value);
			content.value = post.content;
			publishAtLocal.value = post.publishAt ? new Date(post.publishAt) : null;
			selectedIntegrationIds.value = post.targets.filter((target) => target.status === 'pending').map((target) => target.integrationId);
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
