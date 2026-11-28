<template>
	<div class="home-page">
		<el-alert v-if="error" :title="`健康检查失败：${error}`" type="error" show-icon :closable="false" />
		<el-card v-else-if="health" shadow="never">
			<template #header>Worker 健康检查</template>
			<el-descriptions :column="1" border>
				<el-descriptions-item label="环境">{{ health.env }}</el-descriptions-item>
				<el-descriptions-item label="Cron 批量上限">{{ health.cronBatchSize }}</el-descriptions-item>
			</el-descriptions>
		</el-card>
		<el-skeleton v-else :rows="2" animated />
		<el-alert
			class="m0-notice"
			title="M0 骨架阶段"
			description="当前为工程骨架：鉴权（WK cross-token）、平台接入、发布队列将在 M1/M2 逐步接入。"
			type="info"
			show-icon
			:closable="false"
		/>
	</div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { fetchHealth } from '../api/health';
import type { HealthData } from '../api/health';

const health = ref<HealthData | null>(null);
const error = ref<string | null>(null);

onMounted(async () => {
	try {
		health.value = await fetchHealth();
	} catch (e) {
		error.value = e instanceof Error ? e.message : String(e);
	}
});
</script>

<style scoped>
.home-page {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.m0-notice {
	margin-top: 16px;
}
</style>
