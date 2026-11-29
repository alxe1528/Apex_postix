<template>
	<div class="not-found">
		<el-result icon="warning" title="404" sub-title="页面不存在或链接已失效">
			<template #extra>
				<el-button type="primary" @click="$router.push('/')">回到首页</el-button>
			</template>
		</el-result>
	</div>
</template>

<style scoped>
.not-found {
	padding: 60px 0;
}
</style>
