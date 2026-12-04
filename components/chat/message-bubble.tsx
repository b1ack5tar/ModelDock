'use client';

import { memo, useState } from 'react';
import type { Message, MessageAttachment } from '@/lib/types';
import { MessageMarkdown } from './message-markdown';
import { cn } from '@/lib/utils';
import { AlertCircle, ChevronDown, ChevronRight, Download, FileText, Sparkles } from 'lucide-react';
import { formatAttachmentSize, isImageAttachment } from '@/lib/attachments';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface MessageBubbleProps {
  message: Message;
  isStreaming?: boolean;
}

function LoadingDots() {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground" aria-label="正在生成">
      <span className="w-1.5 h-1.5 bg-current rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
      <span className="w-1.5 h-1.5 bg-current rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
      <span className="w-1.5 h-1.5 bg-current rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
    </span>
  );
}

function ReasoningBlock({
  reasoning,
  isThinking,
}: {
  reasoning: string;
  isThinking: boolean;
}) {
  const [expanded, setExpanded] = useState(isThinking);
  const isOpen = isThinking || expanded;

  return (
    <div className="mb-2.5 rounded-xl border border-border/50 bg-muted/35 text-xs">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={isOpen}
      >
        {isOpen ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        <Sparkles className="size-3 shrink-0" />
        <span className="font-medium">{isThinking ? '正在思考…' : '思考过程'}</span>
      </button>
      {isOpen && (
        <div className="border-t border-border/40 px-3 py-2 text-muted-foreground whitespace-pre-wrap break-words leading-relaxed">
          {reasoning}
        </div>
      )}
    </div>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  isStreaming = false,
}: MessageBubbleProps) {
  const [previewImage, setPreviewImage] = useState<MessageAttachment | null>(null);
  const isUser = message.role === 'user';
  const isError = !isUser && message.status === 'error';
  const isStopped = !isUser && message.status === 'stopped';
  const isTruncated = !isUser && message.finishReason === 'length';
  const isThinking = Boolean(isStreaming && message.reasoning && !message.content);

  const renderContent = () => {
    if (isUser) {
      return message.content
        ? <p className="whitespace-pre-wrap break-words">{message.content}</p>
        : null;
    }

    if (isError) {
      return (
        <div className="flex items-start gap-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p className="whitespace-pre-wrap break-words leading-relaxed">{message.content}</p>
        </div>
      );
    }

    if (isStreaming && !message.content && !message.reasoning) {
      return <LoadingDots />;
    }

    return (
      <>
        {message.reasoning && (
          <ReasoningBlock reasoning={message.reasoning} isThinking={isThinking} />
        )}
        {message.content ? (
          <MessageMarkdown content={message.content} />
        ) : isStopped ? (
          <p className="text-sm italic text-muted-foreground">已取消生成</p>
        ) : isTruncated ? (
          <p className="text-sm text-amber-600 dark:text-amber-400">
            思考过程已达到最大输出 Token 限制，尚未生成正文；可在「设置 → 通用设置」中调大最大输出 Token 后重试。
          </p>
        ) : isStreaming ? (
          <LoadingDots />
        ) : null}
        {(isStopped && message.content) && (
          <span className="mt-2 inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
            已停止生成
          </span>
        )}
        {isTruncated && message.content && (
          <span className="mt-2 inline-flex items-center rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-600 dark:text-amber-400">
            输出已达最大 Token 限制
          </span>
        )}
      </>
    );
  };

  return (
    <>
      <div className={cn('flex gap-3', isUser ? 'justify-end' : 'justify-start')}>
        <div
          className={cn(
            'rounded-2xl px-4 py-3 text-[15px] leading-relaxed',
            isUser
              ? 'max-w-[80%] bg-accent text-accent-foreground rounded-2xl rounded-br-md'
              : isError
                ? 'w-full max-w-none rounded-2xl rounded-bl-md border border-destructive/30 bg-destructive/5'
                : 'w-full max-w-none rounded-2xl rounded-bl-md'
          )}
        >
          {message.attachments && message.attachments.length > 0 && (
            <div className={cn('flex flex-wrap gap-2', message.content && 'mb-2')}>
              {message.attachments.map((attachment) => {
                const isImage = isImageAttachment(attachment.mediaType);
                const dataUrl = `data:${attachment.mediaType};base64,${attachment.data}`;

                if (isImage) {
                  return (
                    <button
                      key={attachment.id}
                      type="button"
                      onClick={() => setPreviewImage(attachment)}
                      className="flex min-w-0 max-w-56 items-center gap-2 rounded-xl border border-border/40 bg-background/50 p-1.5 pr-3 text-left hover:bg-background/80"
                      title={`预览 ${attachment.name}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={dataUrl}
                        alt={attachment.name}
                        className="size-12 shrink-0 rounded-lg object-cover"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-medium">{attachment.name}</span>
                        <span className="block text-[10px] text-muted-foreground">
                          {formatAttachmentSize(attachment.size)} · 点击预览
                        </span>
                      </span>
                    </button>
                  );
                }

                return (
                  <a
                    key={attachment.id}
                    href={dataUrl}
                    download={attachment.name}
                    className="flex min-w-0 max-w-56 items-center gap-2 rounded-xl border border-border/40 bg-background/50 p-1.5 pr-3 hover:bg-background/80"
                    title={`下载 ${attachment.name}`}
                  >
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                      <FileText className="size-5" />
                    </span>
                    <span className="min-w-0 text-left">
                      <span className="block truncate text-xs font-medium">{attachment.name}</span>
                      <span className="block text-[10px] text-muted-foreground">
                        {formatAttachmentSize(attachment.size)}
                      </span>
                    </span>
                  </a>
                );
              })}
            </div>
          )}
          {renderContent()}
        </div>
      </div>

      <Dialog open={Boolean(previewImage)} onOpenChange={(open) => { if (!open) setPreviewImage(null); }}>
        <DialogContent className="max-w-3xl">
          {previewImage && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle className="truncate text-sm">{previewImage.name}</DialogTitle>
              </DialogHeader>
              <div className="flex max-h-[70vh] items-center justify-center overflow-auto rounded-lg bg-muted/30 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`data:${previewImage.mediaType};base64,${previewImage.data}`}
                  alt={previewImage.name}
                  className="max-h-[65vh] max-w-full rounded-md object-contain"
                />
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{formatAttachmentSize(previewImage.size)}</span>
                <a
                  href={`data:${previewImage.mediaType};base64,${previewImage.data}`}
                  download={previewImage.name}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-foreground hover:bg-muted/60"
                >
                  <Download className="size-3.5" />
                  下载原图
                </a>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
});
