import { apiFetch } from './client';

export type HealthData = {
	env: string;
	cronBatchSize: string;
};

export function fetchHealth(): Promise<HealthData> {
	return apiFetch<HealthData>('/api/health');
}
