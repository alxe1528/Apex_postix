import type { MeResponseData } from '@postix/shared';
import { apiFetch } from './client';

export function fetchMe(): Promise<MeResponseData> {
	return apiFetch<MeResponseData>('/api/v1/me');
}
