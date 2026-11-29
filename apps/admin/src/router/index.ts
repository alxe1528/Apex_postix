import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
	history: createWebHistory(),
	routes: [
		{
			path: '/',
			name: 'home',
			component: () => import('../pages/HomePage.vue'),
		},
		{
			path: '/integrations',
			name: 'integrations',
			component: () => import('../pages/IntegrationsPage.vue'),
		},
		{
			path: '/media',
			name: 'media',
			component: () => import('../pages/MediaPage.vue'),
		},
		{
			path: '/posts',
			name: 'posts',
			component: () => import('../pages/PostsPage.vue'),
		},
		{
			path: '/posts/new',
			name: 'post-new',
			component: () => import('../pages/PostEditPage.vue'),
		},
		{
			path: '/posts/:id',
			name: 'post-detail',
			component: () => import('../pages/PostDetailPage.vue'),
		},
		{
			path: '/posts/:id/edit',
			name: 'post-edit',
			component: () => import('../pages/PostEditPage.vue'),
		},
		{
			path: '/audit',
			name: 'audit',
			component: () => import('../pages/AuditPage.vue'),
		},
		{
			path: '/:pathMatch(.*)*',
			name: 'not-found',
			component: () => import('../pages/NotFoundPage.vue'),
		},
	],
});
