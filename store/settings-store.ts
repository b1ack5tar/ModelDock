import { create } from 'zustand';
import type { AppSettings, ModelConfig, ProviderConfig } from '@/lib/types';
import { getDB, getSettings, saveSettings, getProviders, saveProvider, deleteProvider } from '@/lib/db';
import { DEFAULT_PROVIDERS, DEFAULT_SETTINGS, isBuiltInProvider } from '@/lib/constants';
import { mergeDiscoveredModels } from '@/lib/model-utils';

interface SettingsStore {
  settings: AppSettings;
  providers: ProviderConfig[];
  isHydrated: boolean;

  hydrate: () => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  addProvider: (provider: ProviderConfig) => Promise<void>;
  updateProvider: (id: string, partial: Partial<ProviderConfig>) => Promise<void>;
  syncProviderModels: (providerId: string, discoveredModels: ModelConfig[]) => Promise<number>;
  resetBuiltInProviderModels: (providerId: string) => Promise<void>;
  removeModel: (providerId: string, modelIndex: number) => Promise<void>;
  removeProvider: (id: string) => Promise<void>;
  setApiKey: (providerId: string, apiKey: string) => Promise<void>;
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  settings: { ...DEFAULT_SETTINGS },
  providers: [],
  isHydrated: false,

  hydrate: async () => {
    try {
      await getDB().initializeDefaults();
      const [settings, providers] = await Promise.all([getSettings(), getProviders()]);
      set({ settings: settings || { ...DEFAULT_SETTINGS }, providers, isHydrated: true });
    } catch (err) {
      console.error('Failed to hydrate settings store:', err);
      set({ isHydrated: true });
    }
  },

  updateSettings: async (partial) => {
    const next = { ...get().settings, ...partial };
    set({ settings: next });
    await saveSettings(next);
  },

  addProvider: async (provider) => {
    set((state) => ({ providers: [...state.providers, provider] }));
    await saveProvider(provider);
  },

  updateProvider: async (id, partial) => {
    const providers = get().providers;
    const idx = providers.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const next = { ...providers[idx], ...partial };
    set({ providers: providers.map((p) => (p.id === id ? next : p)) });
    await saveProvider(next);
  },

  syncProviderModels: async (providerId, discoveredModels) => {
    const providers = get().providers;
    const provider = providers.find((p) => p.id === providerId);
    if (!provider || discoveredModels.length === 0) return 0;

    const merged = mergeDiscoveredModels(providerId, provider.models, discoveredModels);
    const nextProvider = { ...provider, models: merged };
    const nextProviders = providers.map((p) => (p.id === providerId ? nextProvider : p));

    let nextSettings = get().settings;
    let settingsChanged = false;
    if (
      nextSettings.defaultProvider === providerId
      && !merged.some((m) => m.id === nextSettings.defaultModel)
    ) {
      nextSettings = { ...nextSettings, defaultModel: merged[0].id };
      settingsChanged = true;
    }

    set({ providers: nextProviders, ...(settingsChanged ? { settings: nextSettings } : {}) });
    await Promise.all([
      saveProvider(nextProvider),
      ...(settingsChanged ? [saveSettings(nextSettings)] : []),
    ]);
    return merged.length;
  },

  resetBuiltInProviderModels: async (providerId) => {
    const builtIn = DEFAULT_PROVIDERS.find((p) => p.id === providerId);
    const providers = get().providers;
    const existing = providers.find((p) => p.id === providerId);
    if (!builtIn || !existing) return;

    const nextProvider: ProviderConfig = {
      ...existing,
      baseURL: builtIn.baseURL,
      protocol: builtIn.protocol,
      models: builtIn.models.map((m) => ({ ...m })),
    };
    const nextProviders = providers.map((p) => (p.id === providerId ? nextProvider : p));

    let nextSettings = get().settings;
    let settingsChanged = false;
    if (
      nextSettings.defaultProvider === providerId
      && !nextProvider.models.some((m) => m.id === nextSettings.defaultModel)
      && nextProvider.models.length > 0
    ) {
      nextSettings = { ...nextSettings, defaultModel: nextProvider.models[0].id };
      settingsChanged = true;
    }

    set({ providers: nextProviders, ...(settingsChanged ? { settings: nextSettings } : {}) });
    await Promise.all([
      saveProvider(nextProvider),
      ...(settingsChanged ? [saveSettings(nextSettings)] : []),
    ]);
  },

  removeModel: async (providerId, modelIndex) => {
    const providers = get().providers;
    const provider = providers.find((p) => p.id === providerId);
    if (!provider || modelIndex < 0 || modelIndex >= provider.models.length) return;

    const removedModel = provider.models[modelIndex];
    const nextModels = provider.models.filter((_, index) => index !== modelIndex);
    const nextProvider = { ...provider, models: nextModels };
    const nextProviders = providers.map((p) => (p.id === providerId ? nextProvider : p));

    let nextSettings = get().settings;
    let settingsChanged = false;

    if (nextSettings.defaultProvider === providerId && nextSettings.defaultModel === removedModel.id) {
      if (nextModels.length > 0) {
        nextSettings = { ...nextSettings, defaultModel: nextModels[0].id };
        settingsChanged = true;
      } else {
        const fallbackProvider = nextProviders.find((p) => p.models.length > 0);
        if (fallbackProvider) {
          nextSettings = {
            ...nextSettings,
            defaultProvider: fallbackProvider.id,
            defaultModel: fallbackProvider.models[0].id,
          };
          settingsChanged = true;
        }
      }
    }

    set({ providers: nextProviders, ...(settingsChanged ? { settings: nextSettings } : {}) });
    await Promise.all([
      saveProvider(nextProvider),
      ...(settingsChanged ? [saveSettings(nextSettings)] : []),
    ]);
  },

  removeProvider: async (id) => {
    if (isBuiltInProvider(id)) return;

    const providers = get().providers.filter((provider) => provider.id !== id);
    let settings = get().settings;

    if (settings.defaultProvider === id) {
      const fallback = providers.find((provider) => provider.models.length > 0);
      if (fallback) {
        settings = {
          ...settings,
          defaultProvider: fallback.id,
          defaultModel: fallback.models[0].id,
        };
      } else {
        settings = {
          ...settings,
          defaultProvider: providers[0]?.id || DEFAULT_SETTINGS.defaultProvider,
          defaultModel: providers[0]?.models[0]?.id || DEFAULT_SETTINGS.defaultModel,
        };
      }
    }

    set({ providers, settings });
    await Promise.all([deleteProvider(id), saveSettings(settings)]);
  },

  setApiKey: async (providerId, apiKey) => {
    await get().updateProvider(providerId, { apiKey });
  },
}));
