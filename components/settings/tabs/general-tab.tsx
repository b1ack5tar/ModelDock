'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSettingsStore } from '@/store';
import { useTheme } from 'next-themes';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Sun, Moon, Monitor } from 'lucide-react';
import { MAX_OUTPUT_TOKENS, SYSTEM_PROMPT_PRESETS, compareProviders } from '@/lib/constants';
import {
  decodeProviderModelKey,
  encodeProviderModelKey,
  normalizeMaxTokens,
} from '@/lib/model-utils';
import type { AppSettings } from '@/lib/types';

const THEMES: { value: AppSettings['theme']; label: string; icon: typeof Sun }[] = [
  { value: 'dark', label: '暗色', icon: Moon },
  { value: 'light', label: '亮色', icon: Sun },
  { value: 'system', label: '跟随系统', icon: Monitor },
];

export function GeneralTab() {
  const { settings, providers: rawProviders, updateSettings } = useSettingsStore();
  const providers = useMemo(
    () => [...rawProviders].sort(compareProviders),
    [rawProviders]
  );
  const { setTheme } = useTheme();

  const [promptDraft, setPromptDraft] = useState<string | null>(null);
  const [maxTokensDraft, setMaxTokensDraft] = useState<string | null>(null);
  const promptTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (promptTimerRef.current !== null) {
      window.clearTimeout(promptTimerRef.current);
    }
  }, []);

  const displayedPrompt = promptDraft ?? settings.defaultSystemPrompt;
  const displayedMaxTokens = maxTokensDraft ?? String(settings.maxTokens);

  const modelLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const prov of providers) {
      for (const model of prov.models) {
        const key = encodeProviderModelKey(prov.id, model.id);
        labels.set(key, `${prov.name} / ${model.name || model.id}`);
      }
    }
    return labels;
  }, [providers]);

  const currentModelKey = encodeProviderModelKey(settings.defaultProvider, settings.defaultModel);

  const handlePromptChange = (nextValue: string) => {
    setPromptDraft(nextValue);
    if (promptTimerRef.current !== null) {
      window.clearTimeout(promptTimerRef.current);
    }
    promptTimerRef.current = window.setTimeout(() => {
      promptTimerRef.current = null;
      void updateSettings({ defaultSystemPrompt: nextValue });
    }, 300);
  };

  const flushPromptChange = () => {
    if (promptTimerRef.current !== null) {
      window.clearTimeout(promptTimerRef.current);
      promptTimerRef.current = null;
      if (promptDraft !== null) {
        void updateSettings({ defaultSystemPrompt: promptDraft });
      }
    }
    setPromptDraft(null);
  };

  const commitMaxTokens = () => {
    if (maxTokensDraft === null) return;
    const trimmed = maxTokensDraft.trim();
    if (trimmed) {
      const normalized = normalizeMaxTokens(Number(trimmed), settings.maxTokens);
      if (normalized !== settings.maxTokens) {
        void updateSettings({ maxTokens: normalized });
      }
    }
    setMaxTokensDraft(null);
  };

  return (
    <div className="space-y-5 pt-2 px-1">
      <div className="space-y-2">
        <Label className="text-sm">主题</Label>
        <div className="flex gap-2">
          {THEMES.map((t) => (
            <Button
              key={t.value}
              type="button"
              variant={settings.theme === t.value ? 'default' : 'outline'}
              size="sm"
              className="flex-1 gap-1.5"
              onClick={() => {
                setTheme(t.value);
                void updateSettings({ theme: t.value });
              }}
            >
              <t.icon className="w-3.5 h-3.5" />
              {t.label}
            </Button>
          ))}
        </div>
      </div>

      <Separator />

      <div className="space-y-2">
        <Label className="text-sm">默认模型</Label>
        <Select
          value={currentModelKey}
          onValueChange={(val) => {
            if (!val) return;
            const decoded = decodeProviderModelKey(val);
            if (!decoded) return;
            void updateSettings({
              defaultProvider: decoded.providerId,
              defaultModel: decoded.modelId,
            });
          }}
        >
          <SelectTrigger className="h-9 text-sm w-full">
            <SelectValue placeholder="选择默认模型">
              {(value: string | null) =>
                (value && modelLabels.get(value)) || `${settings.defaultProvider} / ${settings.defaultModel}`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {providers.map((prov) =>
              prov.models.map((model, idx) => {
                const value = encodeProviderModelKey(prov.id, model.id);
                return (
                  <SelectItem key={`${value}-${idx}`} value={value}>
                    {prov.name} / {model.name || model.id}
                  </SelectItem>
                );
              })
            )}
          </SelectContent>
        </Select>
      </div>

      <Separator />

      <div className="space-y-2">
        <Label className="text-sm">默认系统提示词</Label>
        <div className="flex gap-1.5 flex-wrap">
          {SYSTEM_PROMPT_PRESETS.map((preset) => (
            <Badge
              key={preset.label}
              variant="outline"
              className="cursor-pointer text-xs"
              onClick={() => {
                if (promptTimerRef.current !== null) {
                  window.clearTimeout(promptTimerRef.current);
                  promptTimerRef.current = null;
                }
                setPromptDraft(null);
                void updateSettings({ defaultSystemPrompt: preset.prompt });
              }}
            >
              {preset.label}
            </Badge>
          ))}
        </div>
        <Textarea
          value={displayedPrompt}
          onChange={(e) => handlePromptChange(e.target.value)}
          onBlur={flushPromptChange}
          rows={3}
          className="text-sm resize-none"
        />
        <p className="text-xs text-muted-foreground">
          用于新建对话；已有对话可在对话顶部栏单独修改系统提示词。
        </p>
      </div>

      <Separator />

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-sm">Temperature</Label>
          <span className="text-sm text-muted-foreground tabular-nums">
            {settings.defaultTemperature.toFixed(1)}
          </span>
        </div>
        <input
          type="range"
          min="0"
          max="2"
          step="0.1"
          value={settings.defaultTemperature}
          onChange={(e) => void updateSettings({ defaultTemperature: parseFloat(e.target.value) })}
          className="w-full accent-primary"
        />
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>精确</span>
          <span>平衡</span>
          <span>创意</span>
        </div>
        {settings.defaultTemperature > 1 && (
          <p className="text-xs text-muted-foreground">
            Anthropic 协议上限为 1.0，请求时会自动限制在 1.0 以内。
          </p>
        )}
      </div>

      <Separator />

      <div className="space-y-2">
        <Label className="text-sm">最大输出 Token</Label>
        <Input
          type="number"
          min={1}
          max={MAX_OUTPUT_TOKENS}
          value={displayedMaxTokens}
          onChange={(e) => {
            const raw = e.target.value;
            setMaxTokensDraft(raw);
            if (raw.trim() !== '') {
              const parsed = Number(raw);
              if (Number.isFinite(parsed) && parsed >= 1) {
                void updateSettings({
                  maxTokens: normalizeMaxTokens(parsed, settings.maxTokens),
                });
              }
            }
          }}
          onBlur={commitMaxTokens}
          className="h-9 text-sm w-32 tabular-nums"
        />
        <p className="text-xs text-muted-foreground">
          实际请求不会超过当前模型配置的最大输出 Token。
        </p>
      </div>
    </div>
  );
}
