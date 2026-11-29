import type { PostCreateInput, PostData, PostListItemData, PostStatus, PostUpdateInput } from '@postix/shared';
import { apiFetch } from './client';

export type PostListResult = { items: PostListItemData[]; total: number };

export function fetchPosts(query: { status?: PostStatus | 'all'; page?: number; pageSize?: number } = {}): Promise<PostListResult> {
	const params = new URLSearchParams({
		status: query.status ?? 'all',
		page: String(query.page ?? 1),
		pageSize: String(query.pageSize ?? 20),
	});
	return apiFetch<PostListResult>(`/api/v1/posts?${params.toString()}`);
}

export function fetchPost(id: string): Promise<PostData> {
	return apiFetch<PostData>(`/api/v1/posts/${encodeURIComponent(id)}`);
}

export function createPost(input: PostCreateInput): Promise<{ id: string }> {
	return apiFetch<{ id: string }>('/api/v1/posts', { method: 'POST', body: JSON.stringify(input) });
}

export function updatePost(id: string, input: PostUpdateInput): Promise<{ updated: boolean }> {
	return apiFetch<{ updated: boolean }>(`/api/v1/posts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) });
}

export function cancelPost(id: string): Promise<{ cancelled: boolean }> {
	return apiFetch<{ cancelled: boolean }>(`/api/v1/posts/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
}

export function retryPost(id: string, targetId?: string): Promise<{ retried: boolean }> {
	const query = targetId ? `?targetId=${encodeURIComponent(targetId)}` : '';
	return apiFetch<{ retried: boolean }>(`/api/v1/posts/${encodeURIComponent(id)}/retry${query}`, { method: 'POST' });
}

export function deletePost(id: string): Promise<{ deleted: boolean }> {
	return apiFetch<{ deleted: boolean }>(`/api/v1/posts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
