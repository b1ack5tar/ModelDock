'use client';

import { useCallback, useEffect, useState } from 'react';
import { useChatStore, useSettingsStore } from '@/store';
import { useTheme } from 'next-themes';
import { Sidebar } from '@/components/layout/sidebar';
import { ChatArea } from '@/components/chat/chat-area';
import { SettingsDialog } from '@/components/settings/settings-dialog';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard';
import { PanelLeftOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STORAGE_KEYS } from '@/lib/constants';
import { safeGetStorageItem, safeSetStorageItem } from '@/lib/storage';

export default function Home() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isSidebarReady, setIsSidebarReady] = useState(false);

  const toggleSidebar = useCallback((open: boolean) => {
    setSidebarOpen(open);
    safeSetStorageItem(STORAGE_KEYS.sidebar, open ? 'open' : 'closed');
  }, []);

  const hydrateChat = useChatStore((s) => s.hydrate);
  const hydrateSettings = useSettingsStore((s) => s.hydrate);
  const isChatHydrated = useChatStore((s) => s.isHydrated);
  const isSettingsHydrated = useSettingsStore((s) => s.isHydrated);
  const settings = useSettingsStore((s) => s.settings);
  const { setTheme } = useTheme();
  const isActiveStreaming = useChatStore((s) =>
    Boolean(s.activeConversationId && s.streamingByConversation[s.activeConversationId]?.isStreaming)
  );
  const stopStreaming = useChatStore((s) => s.stopStreaming);

  useEffect(() => {
    void Promise.all([hydrateChat(), hydrateSettings()]);
  }, [hydrateChat, hydrateSettings]);

  useEffect(() => {
    const sidebarPreference = safeGetStorageItem(STORAGE_KEYS.sidebar);
    const animationFrame = requestAnimationFrame(() => {
      setSidebarOpen(sidebarPreference !== 'closed');
      setIsSidebarReady(true);
    });
    return () => cancelAnimationFrame(animationFrame);
  }, []);

  useEffect(() => {
    if (isSettingsHydrated && settings.theme) {
      setTheme(settings.theme);
    }
  }, [isSettingsHydrated, settings.theme, setTheme]);

  useKeyboardShortcuts({
    onNewChat: () => useChatStore.getState().setActiveConversation(null),
    onStop: () => stopStreaming(),
    isStreaming: isActiveStreaming,
    disabled: settingsOpen,
  });

  if (!isChatHydrated || !isSettingsHydrated || !isSidebarReady) {
    return <div className="h-screen bg-background" aria-hidden="true" />;
  }

  return (
    <div className="relative flex h-screen overflow-hidden bg-background">
      <div
        className={cn(
          'relative h-full shrink-0 overflow-hidden transition-[width] duration-200',
          sidebarOpen ? 'w-72' : 'w-0'
        )}
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen || undefined}
      >
        <div className="h-full w-72">
          <Sidebar
            onOpenSettings={() => setSettingsOpen(true)}
            onToggleSidebar={() => toggleSidebar(false)}
          />
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <ChatArea sidebarOpen={sidebarOpen} />
      </div>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

      {!sidebarOpen && (
        <button
          type="button"
          className="fixed top-2 left-3 z-30 flex h-8 w-8 items-center justify-center rounded-lg border border-border/30 bg-background/90 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:border-border/70 hover:text-foreground"
          onClick={() => toggleSidebar(true)}
          aria-label="打开侧边栏"
          title="打开侧边栏"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
