import { DEFAULT_PROVIDERS, MAX_OUTPUT_TOKENS } from './constants';
import type { ModelConfig, ProviderConfig } from './types';

export function normalizeMaxTokens(value: number, fallback = 4_096): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(1, Math.floor(value)));
}

export function getEffectiveMaxTokens(
  provider: ProviderConfig,
  modelId: string,
  requestedTokens: number
): number {
  const requested = normalizeMaxTokens(requestedTokens);
  const model = provider.models.find(({ id }) => id === modelId);

  if (!model || !Number.isFinite(model.maxTokens) || model.maxTokens < 1) {
    return requested;
  }

  return Math.min(requested, normalizeMaxTokens(model.maxTokens));
}

export function encodeProviderModelKey(providerId: string, modelId: string): string {
  return `${providerId}:${modelId}`;
}

export function decodeProviderModelKey(value: string): { providerId: string; modelId: string } | null {
  const separatorIndex = value.indexOf(':');
  if (separatorIndex <= 0 || separatorIndex === value.length - 1) return null;
  return {
    providerId: value.slice(0, separatorIndex),
    modelId: value.slice(separatorIndex + 1),
  };
}

export function mergeDiscoveredModels(
  providerId: string,
  existingModels: ModelConfig[],
  discoveredModels: ModelConfig[]
): ModelConfig[] {
  const existingMap = new Map(existingModels.map((m) => [m.id, m]));
  const builtInMap = new Map(
    (DEFAULT_PROVIDERS.find((p) => p.id === providerId)?.models || []).map((m) => [m.id, m])
  );

  return discoveredModels.map((discovered) => {
    const existing = existingMap.get(discovered.id);
    const builtIn = builtInMap.get(discovered.id);
    const hasFriendlyDiscoveredName = discovered.name.trim() !== '' && discovered.name !== discovered.id;

    const name = hasFriendlyDiscoveredName
      ? discovered.name
      : existing?.name || builtIn?.name || discovered.id;

    // Prefer authoritative non-default token limits returned by upstream; otherwise preserve known limits.
    const maxTokens = discovered.maxTokens !== 65_536
      ? discovered.maxTokens
      : existing?.maxTokens || builtIn?.maxTokens || discovered.maxTokens;

    return {
      id: discovered.id,
      name,
      maxTokens: normalizeMaxTokens(maxTokens, 65_536),
    };
  });
}
