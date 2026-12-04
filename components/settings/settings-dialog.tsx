'use client';

import { useRef, useState } from 'react';
import { useChatStore, useSettingsStore } from '@/store';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Key, Monitor, Database } from 'lucide-react';
import { toast } from 'sonner';
import { exportAllData, importAllData, clearAllData, parseBackup } from '@/lib/db';
import { ProvidersTab } from './tabs/providers-tab';
import { GeneralTab } from './tabs/general-tab';
import { DataTab } from './tabs/data-tab';
import { APP_SLUG, STORAGE_KEYS } from '@/lib/constants';
import { safeRemoveStorageItem } from '@/lib/storage';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TABS = [
  { id: 'providers', label: 'API 提供商', icon: Key },
  { id: 'general', label: '通用设置', icon: Monitor },
  { id: 'data', label: '数据管理', icon: Database },
] as const;

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const [activeTab, setActiveTab] = useState('providers');
  const [clearConfirmationOpen, setClearConfirmationOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const reHydrate = useSettingsStore((s) => s.hydrate);

  const handleExport = async () => {
    try {
      const data = await exportAllData();
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${APP_SLUG}-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      // Defer revocation so Safari/Firefox can finish initiating download for large backups.
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('数据导出成功');
    } catch (err) {
      toast.error(`导出失败：${(err as Error).message}`);
    }
  };

  const handleImport = () => {
    importInputRef.current?.click();
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      // Validate backup payload before aborting active streams or mutating IndexedDB.
      parseBackup(text);
      useChatStore.getState().discardStreaming();
      await importAllData(text);
      await Promise.all([useChatStore.getState().hydrate(), reHydrate()]);
      toast.success('数据导入成功');
    } catch (err) {
      toast.error(`导入失败：${(err as Error).message}`);
    }
  };

  const handleClear = () => {
    setClearConfirmationOpen(true);
  };

  const confirmClear = async () => {
    try {
      useChatStore.getState().discardStreaming();
      await clearAllData();
      safeRemoveStorageItem(STORAGE_KEYS.activeConversation);
      await Promise.all([useChatStore.getState().hydrate(), reHydrate()]);
      toast.success('数据已清除');
    } catch (err) {
      toast.error(`清除失败：${(err as Error).message}`);
      throw err;
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex h-[calc(100vh-3rem)] max-h-[760px] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 px-5 pb-4 pt-5 pr-14">
            <DialogTitle>设置</DialogTitle>
            <DialogDescription>配置 API、模型和偏好设置</DialogDescription>
          </DialogHeader>

          <div className="mx-4 flex shrink-0 gap-1 rounded-lg bg-muted p-1">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors ${
                  activeTab === tab.id
                    ? 'bg-background shadow-sm font-medium'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => setActiveTab(tab.id)}
              >
                <tab.icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-4 pt-3">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportFileChange}
              aria-label="导入备份文件"
            />
            {activeTab === 'providers' && <ProvidersTab />}
            {activeTab === 'general' && <GeneralTab />}
            {activeTab === 'data' && (
              <DataTab onExport={handleExport} onImport={handleImport} onClear={handleClear} />
            )}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={clearConfirmationOpen}
        onOpenChange={setClearConfirmationOpen}
        title="清除所有数据？"
        description="所有对话、消息、提供商配置和偏好设置都将被永久删除，此操作无法撤销。"
        confirmLabel="清除所有数据"
        pendingLabel="正在清除…"
        onConfirm={confirmClear}
      />
    </>
  );
}
