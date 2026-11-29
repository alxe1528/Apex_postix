import type { PlatformId } from '@postix/shared';
import { notFoundError } from '../errors';
import type { ProviderEnvAccess, SocialProvider } from './types';
import { xProvider } from './x';
import { linkedinProvider } from './linkedin';
import { redditProvider } from './reddit';

/** 平台注册表：新平台在此追加（每个平台一个文件 + 官方文档实现的 OAuth/发布逻辑）。 */
const PROVIDERS: SocialProvider[] = [xProvider, linkedinProvider, redditProvider];

export function listProviders(): SocialProvider[] {
	return PROVIDERS;
}

export function getProvider(platform: string): SocialProvider {
	const provider = PROVIDERS.find((item) => item.platform === platform);
	if (!provider) {
		throw notFoundError(`Unsupported platform: ${platform}`);
	}
	return provider;
}

export function isKnownPlatform(platform: string): platform is PlatformId {
	return PROVIDERS.some((item) => item.platform === platform);
}

export type { ProviderEnvAccess };
