import type { AuthorizeResult, IntegrationData, PlatformInfo } from '@postix/shared';
import { apiFetch } from './client';

export function fetchPlatforms(): Promise<PlatformInfo[]> {
	return apiFetch<PlatformInfo[]>('/api/v1/platforms');
}

export function fetchIntegrations(): Promise<IntegrationData[]> {
	return apiFetch<IntegrationData[]>('/api/v1/integrations');
}

export function authorizeIntegration(platform: string): Promise<AuthorizeResult> {
	return apiFetch<AuthorizeResult>(`/api/v1/integrations/${encodeURIComponent(platform)}/authorize`, { method: 'POST' });
}

export function refreshIntegration(id: string): Promise<IntegrationData> {
	return apiFetch<IntegrationData>(`/api/v1/integrations/${encodeURIComponent(id)}/refresh`, { method: 'POST' });
}

export function deleteIntegration(id: string): Promise<{ deleted: boolean }> {
	return apiFetch<{ deleted: boolean }>(`/api/v1/integrations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
