'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MAX_OUTPUT_TOKENS } from '@/lib/constants';
import { normalizeMaxTokens } from '@/lib/model-utils';
import type { ModelConfig } from '@/lib/types';
import { X } from 'lucide-react';

interface ModelRowProps {
  model: ModelConfig;
  isDuplicateId: boolean;
  onUpdate: (field: keyof ModelConfig, value: string | number) => void;
  onRemove: () => void;
}

export function ModelRow({ model, isDuplicateId, onUpdate, onRemove }: ModelRowProps) {
  const [maxTokensDraft, setMaxTokensDraft] = useState<string | null>(null);
  const displayedMaxTokens = maxTokensDraft ?? String(model.maxTokens);

  const commitMaxTokens = () => {
    if (maxTokensDraft === null) return;
    const trimmed = maxTokensDraft.trim();
    if (trimmed) {
      const normalized = normalizeMaxTokens(Number(trimmed), model.maxTokens);
      if (normalized !== model.maxTokens) {
        onUpdate('maxTokens', normalized);
      }
    }
    setMaxTokensDraft(null);
  };

  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[minmax(0,1fr)_10rem_8rem_1.75rem] items-center gap-2">
        <Input
          value={model.id}
          onChange={(e) => onUpdate('id', e.target.value)}
          className="h-8 min-w-0 text-sm"
          placeholder="Model ID"
          aria-label={`${model.name || '未命名'} 模型 ID`}
          aria-invalid={!model.id.trim() || isDuplicateId}
        />
        <Input
          value={model.name}
          onChange={(e) => onUpdate('name', e.target.value)}
          className="h-8 text-sm"
          placeholder="显示名称"
          aria-label={`${model.name || model.id} 显示名称`}
        />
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
                onUpdate('maxTokens', normalizeMaxTokens(parsed, model.maxTokens));
              }
            }
          }}
          onBlur={commitMaxTokens}
          className="h-8 text-sm tabular-nums"
          aria-label={`${model.name || model.id} 最大输出 Token`}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
        >
          <X className="w-3.5 h-3.5" />
          <span className="sr-only">删除模型</span>
        </Button>
      </div>
      {!model.id.trim() && (
        <p className="px-1 text-[11px] text-destructive">模型 ID 不能为空</p>
      )}
      {isDuplicateId && (
        <p className="px-1 text-[11px] text-destructive">模型 ID 重复，请修改为唯一值</p>
      )}
    </div>
  );
}
