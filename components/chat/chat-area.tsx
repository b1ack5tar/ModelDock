'use client';

import { useState } from 'react';
import { useChatStore } from '@/store';
import { MessageList } from './message-list';
import { ChatInput } from './chat-input';
import { EmptyState } from './empty-state';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SYSTEM_PROMPT_PRESETS } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface ChatAreaProps {
  sidebarOpen?: boolean;
}

export function ChatArea({ sidebarOpen = true }: ChatAreaProps) {
  const activeId = useChatStore((s) => s.activeConversationId);
  const activeConv = useChatStore((s) =>
    s.activeConversationId
      ? s.conversations.find((c) => c.id === s.activeConversationId)
      : undefined
  );
  const messages = useChatStore((s) => (activeId ? s.messages[activeId] : undefined));
  const isLoaded = useChatStore((s) => (activeId ? Boolean(s.loadedConversations[activeId]) : true));
  const isStreaming = useChatStore((s) =>
    Boolean(activeId && s.streamingByConversation[activeId]?.isStreaming)
  );
  const updateConversationSystemPrompt = useChatStore((s) => s.updateConversationSystemPrompt);

  const [promptOpen, setPromptOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState('');

  // Keep MessageList mounted while an existing conversation is loading or streaming to avoid layout jumps.
  const showMessageList = Boolean(
    activeId && ((messages && messages.length > 0) || !isLoaded || isStreaming)
  );

  const openPromptDialog = () => {
    if (!activeConv) return;
    setPromptDraft(activeConv.systemPrompt);
    setPromptOpen(true);
  };

  const handleSavePrompt = async () => {
    if (!activeConv) return;
    try {
      await updateConversationSystemPrompt(activeConv.id, promptDraft);
      setPromptOpen(false);
      toast.success('当前对话的系统提示词已更新');
    } catch (err) {
      toast.error(`保存失败：${(err as Error).message}`);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {activeConv && (
        <div
          className={cn(
            'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/15 px-4',
            !sidebarOpen && 'pl-14'
          )}
        >
          <span className="truncate text-xs font-medium text-muted-foreground">
            {activeConv.title}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={openPromptDialog}
            title="编辑当前对话的系统提示词"
          >
            <SlidersHorizontal className="size-3.5" />
            <span>系统提示词</span>
          </Button>
        </div>
      )}

      {showMessageList ? (
        <MessageList />
      ) : (
        <>
          <div className="flex-1" />
          {!activeId && <EmptyState />}
        </>
      )}
      <ChatInput />
      {!showMessageList && <div className="flex-[2]" />}

      <Dialog open={promptOpen} onOpenChange={setPromptOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>当前对话系统提示词</DialogTitle>
            <DialogDescription>
              仅对当前对话生效，后续发送的消息将使用此系统提示词。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {SYSTEM_PROMPT_PRESETS.map((preset) => (
                <Badge
                  key={preset.label}
                  variant="outline"
                  className="cursor-pointer text-xs"
                  onClick={() => setPromptDraft(preset.prompt)}
                >
                  {preset.label}
                </Badge>
              ))}
            </div>
            <Textarea
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              rows={5}
              placeholder="输入当前对话的系统提示词..."
              className="text-sm resize-y"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPromptOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={handleSavePrompt}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
