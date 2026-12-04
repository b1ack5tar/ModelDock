'use client';

import { useMemo, useState } from 'react';
import { useChatStore, useSettingsStore } from '@/store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import type { ModelConfig, ProviderConfig, ProviderProtocol } from '@/lib/types';
import {
  compareProviders,
  isBuiltInProvider,
  resolveProviderProtocol,
} from '@/lib/constants';
import { Plus, Eye, EyeOff, Trash2, RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import { ModelRow } from './model-row';

function isValidHttpUrl(value: string): boolean {
  if (!value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function ProvidersTab() {
  const {
    providers: rawProviders,
    addProvider,
    updateProvider,
    syncProviderModels,
    resetBuiltInProviderModels,
    removeModel: storeRemoveModel,
    removeProvider,
    setApiKey,
  } = useSettingsStore();
  const conversations = useChatStore((state) => state.conversations);
  const providers = useMemo(
    () => [...rawProviders].sort(compareProviders),
    [rawProviders]
  );
  const [selectedProviderId, setSelectedProviderId] = useState(providers[0]?.id || 'deepseek');
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [pendingDeleteProviderId, setPendingDeleteProviderId] = useState<string | null>(null);
  const [isSyncingModels, setIsSyncingModels] = useState(false);

  const selectedProvider = providers.find((p) => p.id === selectedProviderId) || providers[0];
  const selectedProtocol: ProviderProtocol = selectedProvider
    ? resolveProviderProtocol(selectedProvider)
    : 'openai';

  const duplicateModelIds = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    if (!selectedProvider) return duplicates;
    for (const model of selectedProvider.models) {
      const normalized = model.id.trim();
      if (!normalized) continue;
      if (seen.has(normalized)) duplicates.add(normalized);
      else seen.add(normalized);
    }
    return duplicates;
  }, [selectedProvider]);

  const toggleShowKey = (id: string) => {
    setShowKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleAddProvider = async () => {
    const provider: ProviderConfig = {
      id: `custom-${uuidv4()}`,
      name: '自定义提供商',
      protocol: 'openai',
      baseURL: '',
      apiKey: '',
      models: [],
    };

    try {
      await addProvider(provider);
      setSelectedProviderId(provider.id);
      setPendingDeleteProviderId(null);
      toast.success('已添加自定义提供商');
    } catch (err) {
      toast.error(`添加提供商失败：${(err as Error).message}`);
    }
  };

  const handleRemoveProvider = async () => {
    if (!selectedProvider || isBuiltInProvider(selectedProvider.id)) return;

    if (conversations.some(({ providerId }) => providerId === selectedProvider.id)) {
      toast.error('该提供商仍被对话使用，请先切换或删除相关对话');
      return;
    }

    if (pendingDeleteProviderId !== selectedProvider.id) {
      setPendingDeleteProviderId(selectedProvider.id);
      return;
    }

    const fallback = providers.find(({ id }) => id !== selectedProvider.id);
    try {
      await removeProvider(selectedProvider.id);
      setSelectedProviderId(fallback?.id || 'deepseek');
      setPendingDeleteProviderId(null);
      toast.success('提供商已删除');
    } catch (err) {
      toast.error(`删除提供商失败：${(err as Error).message}`);
    }
  };

  const handleSyncModels = async () => {
    if (!selectedProvider || isSyncingModels) return;
    if (!selectedProvider.apiKey.trim()) {
      toast.error(`请先填写 ${selectedProvider.name || '提供商'} 的 API Key`);
      return;
    }
    if (!isValidHttpUrl(selectedProvider.baseURL)) {
      toast.error('请先填写有效的 Base URL');
      return;
    }

    setIsSyncingModels(true);
    try {
      const response = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedProvider.id,
          protocol: selectedProtocol,
          apiKey: selectedProvider.apiKey,
          baseURL: selectedProvider.baseURL,
        }),
      });
      const payload = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
      if (!response.ok) {
        throw new Error(payload.error || `请求失败 (${response.status})`);
      }

      const discovered: ModelConfig[] = Array.isArray(payload.models) ? payload.models : [];
      if (discovered.length === 0) {
        toast.info(`连接成功 (${payload.latencyMs}ms)，但接口未返回可用模型`);
        return;
      }

      const count = await syncProviderModels(selectedProvider.id, discovered);
      toast.success(`连接成功 (${payload.latencyMs}ms)，已同步 ${count} 个最新模型`);
    } catch (err) {
      toast.error(`同步失败：${(err as Error).message}`);
    } finally {
      setIsSyncingModels(false);
    }
  };

  const handleResetBuiltIn = async () => {
    if (!selectedProvider || !isBuiltInProvider(selectedProvider.id)) return;
    try {
      await resetBuiltInProviderModels(selectedProvider.id);
      toast.success(`已恢复 ${selectedProvider.name} 最新推荐模型预设`);
    } catch (err) {
      toast.error(`恢复预设失败：${(err as Error).message}`);
    }
  };

  const addModel = () => {
    if (!selectedProvider) return;
    const newModel: ModelConfig = {
      id: `custom-${uuidv4().slice(0, 8)}`,
      name: '新模型',
      maxTokens: 65536,
    };
    void updateProvider(selectedProvider.id, { models: [...selectedProvider.models, newModel] });
  };

  const updateModel = (idx: number, field: keyof ModelConfig, value: string | number) => {
    if (!selectedProvider) return;
    const models = [...selectedProvider.models];
    models[idx] = {
      ...models[idx],
      [field]: value,
    };
    void updateProvider(selectedProvider.id, { models });
  };

  const removeModel = (idx: number) => {
    if (!selectedProvider) return;
    void storeRemoveModel(selectedProvider.id, idx);
  };

  const showBaseUrlWarning = Boolean(
    selectedProvider
      && selectedProvider.baseURL.trim()
      && !isValidHttpUrl(selectedProvider.baseURL)
  );

  return (
    <div className="space-y-5 px-1">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {providers.map((prov) => (
            <Badge
              key={prov.id}
              variant={selectedProvider?.id === prov.id ? 'default' : 'outline'}
              className="cursor-pointer"
              onClick={() => {
                setSelectedProviderId(prov.id);
                setPendingDeleteProviderId(null);
              }}
            >
              {prov.name || '未命名提供商'}
            </Badge>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 gap-1.5"
          onClick={handleAddProvider}
        >
          <Plus className="w-3.5 h-3.5" />
          添加提供商
        </Button>
      </div>

      {selectedProvider && (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-sm">提供商名称</Label>
              {!isBuiltInProvider(selectedProvider.id) && (
                <div className="flex items-center gap-1">
                  {pendingDeleteProviderId === selectedProvider.id && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7"
                      onClick={() => setPendingDeleteProviderId(null)}
                    >
                      取消
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant={pendingDeleteProviderId === selectedProvider.id ? 'destructive' : 'ghost'}
                    size="sm"
                    className={pendingDeleteProviderId === selectedProvider.id
                      ? 'h-7 gap-1.5'
                      : 'h-7 gap-1.5 text-muted-foreground hover:text-destructive'}
                    onClick={handleRemoveProvider}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {pendingDeleteProviderId === selectedProvider.id ? '确认删除' : '删除提供商'}
                  </Button>
                </div>
              )}
            </div>
            <Input
              value={selectedProvider.name}
              onChange={(e) => void updateProvider(selectedProvider.id, { name: e.target.value })}
              placeholder="提供商名称"
              className="h-9 text-sm"
            />
          </div>

          {!isBuiltInProvider(selectedProvider.id) && (
            <div className="space-y-1.5">
              <Label className="text-sm">接口协议</Label>
              <div className="flex gap-2">
                {(
                  [
                    { value: 'openai', label: 'OpenAI Chat Completions 兼容' },
                    { value: 'anthropic', label: 'Anthropic Messages 兼容' },
                  ] as const
                ).map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    variant={selectedProtocol === option.value ? 'default' : 'outline'}
                    size="sm"
                    className="flex-1 text-xs"
                    onClick={() => void updateProvider(selectedProvider.id, { protocol: option.value })}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="text-sm">API Key</Label>
            <div className="relative">
              <Input
                type={showKeys[selectedProvider.id] ? 'text' : 'password'}
                value={selectedProvider.apiKey}
                onChange={(e) => void setApiKey(selectedProvider.id, e.target.value)}
                placeholder={`输入 ${selectedProvider.name || '提供商'} API Key...`}
                className="h-9 text-sm pr-10"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-0 top-0 h-9 w-9"
                onClick={() => toggleShowKey(selectedProvider.id)}
                aria-label={showKeys[selectedProvider.id] ? '隐藏 API Key' : '显示 API Key'}
              >
                {showKeys[selectedProvider.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-sm">Base URL</Label>
            <Input
              value={selectedProvider.baseURL}
              onChange={(e) => void updateProvider(selectedProvider.id, { baseURL: e.target.value })}
              placeholder={
                selectedProtocol === 'anthropic'
                  ? 'https://api.anthropic.com/v1'
                  : 'https://api.example.com/v1'
              }
              className="h-9 text-sm"
              aria-invalid={showBaseUrlWarning}
            />
            {showBaseUrlWarning && (
              <p className="text-xs text-destructive">请输入以 http:// 或 https:// 开头的有效地址</p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-sm">模型列表</Label>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={() => void handleSyncModels()}
                  disabled={isSyncingModels}
                  title="验证连接并从上游 /models 接口拉取最新模型"
                >
                  <RefreshCw className={`w-3 h-3 ${isSyncingModels ? 'animate-spin' : ''}`} />
                  {isSyncingModels ? '同步中…' : '测试并同步模型'}
                </Button>
                {isBuiltInProvider(selectedProvider.id) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => void handleResetBuiltIn()}
                    title="重置为当前官方推荐模型预设（保留 API Key）"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复预设
                  </Button>
                )}
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={addModel}>
                  <Plus className="w-3.5 h-3.5" />
                  <span className="sr-only">添加模型</span>
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              {selectedProvider.models.length === 0 && (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  暂无模型，可点击「测试并同步模型」自动拉取，或点击加号手动添加
                </p>
              )}
              {selectedProvider.models.length > 0 && (
                <div className="grid grid-cols-[minmax(0,1fr)_10rem_8rem_1.75rem] gap-2 px-1 text-[11px] text-muted-foreground">
                  <span>模型 ID</span>
                  <span>显示名称</span>
                  <span>最大输出 Token</span>
                  <span />
                </div>
              )}
              {selectedProvider.models.map((model, idx) => (
                <ModelRow
                  key={`${selectedProvider.id}-${idx}`}
                  model={model}
                  isDuplicateId={duplicateModelIds.has(model.id.trim())}
                  onUpdate={(field, value) => updateModel(idx, field, value)}
                  onRemove={() => removeModel(idx)}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
