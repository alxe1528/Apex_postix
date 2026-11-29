import type {
	MediaBatchDeleteResult,
	MediaCleanupInput,
	MediaCleanupResult,
	MediaData,
	MediaListResult,
	MediaStatsData,
	MediaUploadInitResult,
} from '@postix/shared';
import { apiFetch, ApiRequestError } from './client';
import { loadToken } from './token';

export type { MediaCleanupInput };

export function fetchMediaStats(): Promise<MediaStatsData> {
	return apiFetch<MediaStatsData>('/api/v1/media/stats');
}

export function fetchMediaList(
	query: { usage?: 'all' | 'unused'; uploadedBefore?: string; page?: number; pageSize?: number } = {},
): Promise<MediaListResult> {
	const params = new URLSearchParams({
		usage: query.usage ?? 'all',
		page: String(query.page ?? 1),
		pageSize: String(query.pageSize ?? 30),
	});
	if (query.uploadedBefore) {
		params.set('uploadedBefore', query.uploadedBefore);
	}
	return apiFetch<MediaListResult>(`/api/v1/media/?${params.toString()}`);
}

export function deleteMedia(id: string): Promise<{ freedBytes: number }> {
	return apiFetch<{ freedBytes: number }>(`/api/v1/media/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function batchDeleteMedia(ids: string[]): Promise<MediaBatchDeleteResult> {
	return apiFetch<MediaBatchDeleteResult>('/api/v1/media/batch-delete', { method: 'POST', body: JSON.stringify({ ids }) });
}

export function cleanupMedia(input: MediaCleanupInput): Promise<MediaCleanupResult> {
	return apiFetch<MediaCleanupResult>('/api/v1/media/cleanup', { method: 'POST', body: JSON.stringify(input) });
}

/**
 * 两步上传：upload-init 登记 → PUT 原始字节（带 Bearer；直传不走 /api/v1 的 fetch 封装以便流式传 body）。
 * 失败时 init 的 pending 行由 cron 孤儿回收（24h 后标 error）。
 */
export async function uploadMedia(file: File, onProgress?: (percent: number) => void): Promise<MediaData> {
	const init = await apiFetch<MediaUploadInitResult>('/api/v1/media/upload-init', {
		method: 'POST',
		body: JSON.stringify({ filename: file.name, mimeType: file.type, sizeBytes: file.size }),
	});
	onProgress?.(10);

	const headers: Record<string, string> = { 'content-type': file.type || 'application/octet-stream' };
	const token = loadToken();
	if (token) {
		headers.authorization = `Bearer ${token}`;
	}

	const uploadResponse = await fetch(init.uploadUrl, {
		method: 'PUT',
		headers,
		body: file,
	});
	onProgress?.(80);

	if (!uploadResponse.ok) {
		let message = `上传失败（${uploadResponse.status}）`;
		try {
			const body = (await uploadResponse.json()) as { error?: { message?: string } };
			if (body.error?.message) {
				message = body.error.message;
			}
		} catch {
			// 非 JSON 错误体
		}
		throw new ApiRequestError('UPLOAD_FAILED', message, uploadResponse.status);
	}

	const media = (await uploadResponse.json()) as { ok: boolean; data: MediaData };
	onProgress?.(100);
	return media.data;
}
