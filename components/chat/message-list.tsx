'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { useChatStore } from '@/store';
import { MessageBubble } from './message-bubble';
import { useShallow } from 'zustand/react/shallow';
import { ArrowDown, Check, Copy, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { copyText } from '@/lib/clipboard';
import { Button } from '@/components/ui/button';

const NEAR_BOTTOM_THRESHOLD_PX = 48;

export function MessageList() {
  const activeId = useChatStore((s) => s.activeConversationId);
  const messages = useChatStore(
    useShallow((s) => (activeId ? s.messages[activeId] || [] : []))
  );
  const isLoaded = useChatStore((s) => (activeId ? Boolean(s.loadedConversations[activeId]) : true));
  const streaming = useChatStore((s) => (activeId ? s.streamingByConversation[activeId] : undefined));
  const isRegenerating = useChatStore((s) =>
    Boolean(activeId && s.regeneratingByConversation[activeId])
  );
  const regenerateLast = useChatStore((s) => s.regenerateLast);
  const deleteMessage = useChatStore((s) => s.deleteMessage);
  const editAndResend = useChatStore((s) => s.editAndResend);

  const containerRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');

  const isStreaming = Boolean(streaming?.isStreaming);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const container = containerRef.current;
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior });
  }, []);

  // Reset scroll state and jump to bottom immediately when switching conversations.
  useEffect(() => {
    shouldAutoScrollRef.current = true;
    lastScrollTopRef.current = 0;
    const frame = requestAnimationFrame(() => {
      setIsNearBottom(true);
      setEditingMessageId(null);
      scrollToBottom('auto');
    });
    return () => cancelAnimationFrame(frame);
  }, [activeId, scrollToBottom]);

  // Follow streaming and new messages without jitter when user hasn't scrolled away.
  useEffect(() => {
    if (!shouldAutoScrollRef.current) return;
    scrollToBottom('auto');
  }, [messages.length, streaming?.content, streaming?.reasoning, scrollToBottom]);

  // Track user scroll position and scroll direction.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = container;
      const distanceToBottom = scrollHeight - scrollTop - clientHeight;
      const nearBottom = distanceToBottom <= NEAR_BOTTOM_THRESHOLD_PX;
      const scrolledUp = scrollTop < lastScrollTopRef.current - 2;
      lastScrollTopRef.current = scrollTop;

      if (nearBottom) {
        shouldAutoScrollRef.current = true;
        setIsNearBottom(true);
      } else if (scrolledUp) {
        shouldAutoScrollRef.current = false;
        setIsNearBottom(false);
      } else if (!shouldAutoScrollRef.current) {
        setIsNearBottom(false);
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => container.removeEventListener('scroll', handleScroll);
  }, []);

  if (!activeId) return null;

  const showScrollButton = !isNearBottom && messages.length > 0;
  const lastMessage = messages.at(-1);

  const handleCopy = async (content: string) => {
    if (!content) return;

    try {
      await copyText(content);
      toast.success('回复已复制');
    } catch {
      toast.error('复制失败，请重试');
    }
  };

  const handleRegenerate = async () => {
    try {
      shouldAutoScrollRef.current = true;
      await regenerateLast(activeId);
    } catch (err) {
      toast.error(`重新生成失败：${(err as Error).message}`);
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    try {
      await deleteMessage(activeId, messageId);
    } catch (err) {
      toast.error(`删除消息失败：${(err as Error).message}`);
    }
  };

  const handleSaveEdit = async (messageId: string) => {
    setEditingMessageId(null);
    shouldAutoScrollRef.current = true;
    const result = await editAndResend(activeId, messageId, editingDraft);
    if (!result.started && result.error) {
      toast.error(result.error);
    }
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div className="h-full overflow-y-auto" ref={containerRef}>
        <div className="max-w-[800px] mx-auto px-4 py-6 space-y-4">
          {!isLoaded && messages.length === 0 && (
            <div className="flex items-center justify-center py-20">
              <p className="text-xs text-muted-foreground/50">正在加载对话…</p>
            </div>
          )}

          {isLoaded && messages.length === 0 && !isStreaming && (
            <div className="flex items-center justify-center py-20">
              <p className="text-sm text-muted-foreground/40">发送消息开始对话</p>
            </div>
          )}

          {messages.map((msg) => {
            const isAssistant = msg.role === 'assistant';
            const isError = isAssistant && msg.status === 'error';
            const canRegenerate = msg.id === lastMessage?.id && !isStreaming;
            const isEditing = editingMessageId === msg.id;

            return (
              <div key={msg.id} className="group/msg space-y-1">
                {isEditing ? (
                  <div className="ml-auto max-w-[80%] space-y-2 rounded-2xl border border-border bg-card p-3 shadow-sm">
                    <textarea
                      value={editingDraft}
                      onChange={(e) => setEditingDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSaveEdit(msg.id);
                        }
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          setEditingMessageId(null);
                        }
                      }}
                      rows={3}
                      autoFocus
                      className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                      aria-label="编辑消息"
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        onClick={() => setEditingMessageId(null)}
                      >
                        <X className="size-3.5" />
                        取消
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        onClick={() => void handleSaveEdit(msg.id)}
                      >
                        <Check className="size-3.5" />
                        保存并重发
                      </Button>
                    </div>
                  </div>
                ) : (
                  <MessageBubble message={msg} />
                )}

                {!isEditing && isAssistant && (
                  <div className="flex items-center gap-1 pl-2">
                    {!isError && msg.content && (
                      <button
                        type="button"
                        className="inline-flex h-8 items-center justify-center rounded-lg px-2 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                        onClick={() => handleCopy(msg.content)}
                        aria-label="复制此回复"
                        title="复制"
                      >
                        <Copy className="size-4" />
                      </button>
                    )}
                    {canRegenerate && (
                      <button
                        type="button"
                        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs leading-none text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                        onClick={handleRegenerate}
                        disabled={isRegenerating}
                        aria-label={isError ? '重试生成回复' : '重新生成上一条回复'}
                      >
                        <RotateCcw className={`size-4 ${isRegenerating ? 'animate-spin' : ''}`} />
                        {isRegenerating ? '正在重新生成' : isError ? '重试' : '重新生成'}
                      </button>
                    )}
                    {!isStreaming && (
                      <button
                        type="button"
                        className="inline-flex h-8 items-center justify-center rounded-lg px-2 text-muted-foreground opacity-0 transition-opacity hover:bg-muted/60 hover:text-destructive group-hover/msg:opacity-100 group-focus-within/msg:opacity-100"
                        onClick={() => handleDeleteMessage(msg.id)}
                        aria-label="删除此消息"
                        title="删除"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {!isEditing && !isAssistant && !isStreaming && (
                  <div className="flex items-center justify-end gap-1 pr-1 opacity-0 transition-opacity group-hover/msg:opacity-100 group-focus-within/msg:opacity-100">
                    <button
                      type="button"
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      onClick={() => {
                        setEditingMessageId(msg.id);
                        setEditingDraft(msg.content);
                      }}
                      aria-label="编辑并重发"
                      title="编辑并重发"
                    >
                      <Pencil className="size-3" />
                    </button>
                    <button
                      type="button"
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-destructive"
                      onClick={() => handleDeleteMessage(msg.id)}
                      aria-label="删除此消息"
                      title="删除"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {isStreaming && streaming && (
            <MessageBubble
              message={{
                id: 'streaming',
                conversationId: activeId,
                role: 'assistant',
                content: streaming.content,
                ...(streaming.reasoning ? { reasoning: streaming.reasoning } : {}),
                createdAt: 0,
              }}
              isStreaming
            />
          )}
        </div>
      </div>

      {/* Scroll-to-bottom button */}
      {showScrollButton && (
        <button
          type="button"
          className="absolute bottom-3 left-1/2 z-20 flex size-9 -translate-x-1/2 items-center justify-center rounded-full border border-border/50 bg-background/95 text-muted-foreground shadow-lg backdrop-blur-sm transition-[background-color,border-color,color,box-shadow] hover:border-border hover:bg-background hover:text-foreground hover:shadow-xl"
          onClick={() => {
            shouldAutoScrollRef.current = true;
            setIsNearBottom(true);
            scrollToBottom('smooth');
          }}
          aria-label="滚动到最新消息"
          title="滚动到最新消息"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
