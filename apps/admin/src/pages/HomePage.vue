<template>
	<div class="home-page">
		<!-- 无令牌：接入引导（WK 后台一键进入 / 手动粘贴） -->
		<template v-if="!session.hasToken">
			<el-alert
				title="尚未接入 WK 令牌"
				description="postix 无独立登录。请在 WK 后台点击「社媒工作台」进入；若浏览器拦截了新窗口，可用下方粘贴入口。"
				type="info"
				show-icon
				:closable="false"
			/>
			<el-card shadow="never">
				<template #header>粘贴接入令牌</template>
				<el-input v-model="pastedToken" type="textarea" :rows="4" placeholder="粘贴从 WK 后台「复制工作台令牌」取得的 JWT" />
				<div class="paste-actions">
					<el-button type="primary" :disabled="!pastedToken.trim()" @click="applyPastedToken">进入工作台</el-button>
				</div>
			</el-card>
		</template>

		<!-- 有令牌：身份与链路状态 -->
		<template v-else>
			<el-card v-if="me" shadow="never">
				<template #header>当前身份（GET /api/v1/me）</template>
				<el-descriptions :column="2" border>
					<el-descriptions-item label="用户">{{ me.user.name }}（{{ me.user.id }}）</el-descriptions-item>
					<el-descriptions-item label="令牌到期">{{ new Date(me.exp * 1000).toLocaleString() }}</el-descriptions-item>
					<el-descriptions-item label="数据范围">
						<el-tag v-if="me.platformLevel" size="small">平台级（GLOBAL）</el-tag>
						<el-tag v-for="industry in session.industries" :key="industry.id" size="small" class="scope-tag">
							{{ industry.name }}
						</el-tag>
					</el-descriptions-item>
					<el-descriptions-item label="当前行业">
						{{ session.selectedIndustryId ?? (session.industries.length === 1 ? session.industries[0]?.name : '平台级/未选择') }}
					</el-descriptions-item>
				</el-descriptions>
			</el-card>
			<el-card v-else-if="meError" shadow="never">
				<el-alert :title="`身份接口调用失败：${meError}`" type="error" show-icon :closable="false" />
			</el-card>

			<el-card v-if="health" shadow="never">
				<template #header>Worker 健康检查</template>
				<el-descriptions :column="2" border>
					<el-descriptions-item label="环境">{{ health.env }}</el-descriptions-item>
					<el-descriptions-item label="Cron 批量上限">{{ health.cronBatchSize }}</el-descriptions-item>
				</el-descriptions>
			</el-card>

			<el-alert
				class="stage-notice"
				title="M3 多平台阶段"
				description="已支持 X（Twitter）、LinkedIn、Reddit 账号绑定与定时发布（文本，按平台独立文案，Reddit 需指定版块）。图片发布与媒体库将在 M4 落地。"
				type="info"
				show-icon
				:closable="false"
			/>
		</template>
	</div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import type { MeResponseData } from '@postix/shared';
import { useSessionStore } from '../stores/session';
import { fetchMe } from '../api/me';
import { fetchHealth } from '../api/health';
import type { HealthData } from '../api/health';

const session = useSessionStore();
const route = useRoute();
const me = ref<MeResponseData | null>(null);
const meError = ref<string | null>(null);
const health = ref<HealthData | null>(null);
const pastedToken = ref('');

async function loadIdentity(): Promise<void> {
	if (!session.hasToken) {
		me.value = null;
		return;
	}

	meError.value = null;
	me.value = null;
	try {
		me.value = await fetchMe();
	} catch (e) {
		meError.value = e instanceof Error ? e.message : String(e);
	}
}

function applyPastedToken(): void {
	session.applyToken(pastedToken.value.trim());
	pastedToken.value = '';
}

/** OAuth 回调重定向提示（/api/v1/integrations/callback 成功后 302 回来带的 query）。 */
function showIntegrationResult(): void {
	const result = route.query.integration;
	if (result === 'bound') {
		const account = typeof route.query.account === 'string' ? route.query.account : '';
		ElMessage.success(`平台账号绑定成功${account ? `：${account}` : ''}`);
	} else if (result === 'failed') {
		const message = typeof route.query.message === 'string' ? route.query.message : '';
		ElMessage.error(`绑定失败${message ? `：${message}` : ''}`);
	}
}

onMounted(async () => {
	showIntegrationResult();
	void loadIdentity();
	try {
		health.value = await fetchHealth();
	} catch {
		// 健康检查失败时 /me 区域已由自身错误展示
	}
});

// 令牌变化（跳转/粘贴/401 清除）后自动刷新身份卡片
watch(
	() => session.token,
	() => void loadIdentity(),
);
</script>

<style scoped>
.home-page {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.scope-tag {
	margin-right: 4px;
}

.paste-actions {
	margin-top: 12px;
}

.stage-notice {
	margin-top: 4px;
}
</style>
