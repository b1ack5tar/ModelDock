// ============================================================
// Client-side NDJSON streaming client for POST /api/chat
// ============================================================

import { resolveProviderProtocol } from './constants';
import { getEffectiveMaxTokens } from './model-utils';
import { createStreamLineParser } from './stream-protocol';
import type { ApiMessagePayload } from './chat-utils';
import type { AppSettings, ProviderConfig } from './types';

export type ChatStreamOutcome =
  | { kind: 'done'; content: string; reasoning: string; finishReason?: string }
  | { kind: 'aborted'; content: string; reasoning: string }
  | { kind: 'error'; content: string; reasoning: string; error: string }
  | { kind: 'stale' };

export interface StreamChatOptions {
  messages: ApiMessagePayload[];
  provider: ProviderConfig;
  modelId: string;
  settings: AppSettings;
  signal: AbortSignal;
  isActive: () => boolean;
  onUpdate: (content: string, reasoning: string) => void;
}

function scheduleFrame(callback: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const id = window.requestAnimationFrame(callback);
    return () => window.cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 0);
  return () => clearTimeout(id);
}

export async function streamChatCompletion(
  options: StreamChatOptions
): Promise<ChatStreamOutcome> {
  const { messages, provider, modelId, settings, signal, isActive, onUpdate } = options;
  const maxTokens = getEffectiveMaxTokens(provider, modelId, settings.maxTokens);

  let fullContent = '';
  let fullReasoning = '';
  let finishReason: string | undefined;
  let streamError: string | null = null;
  let cancelPendingFlush: (() => void) | null = null;

  const flush = () => {
    cancelPendingFlush = null;
    if (!isActive()) return;
    onUpdate(fullContent, fullReasoning);
  };

  const scheduleFlush = () => {
    if (cancelPendingFlush) return;
    cancelPendingFlush = scheduleFrame(flush);
  };

  const clearPendingFlush = () => {
    if (cancelPendingFlush) {
      cancelPendingFlush();
      cancelPendingFlush = null;
    }
  };

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages,
        providerConfig: {
          id: provider.id,
          protocol: resolveProviderProtocol(provider),
          apiKey: provider.apiKey,
          baseURL: provider.baseURL,
        },
        modelId,
        temperature: settings.defaultTemperature,
        maxTokens,
      }),
      signal,
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
      throw new Error(errBody.error || errBody.message || `请求失败 (${response.status})`);
    }

    if (!response.body) {
      throw new Error('模型服务未返回响应内容');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = createStreamLineParser((event) => {
      if (event.type === 'text') {
        fullContent += event.delta;
        scheduleFlush();
      } else if (event.type === 'reasoning') {
        fullReasoning += event.delta;
        scheduleFlush();
      } else if (event.type === 'finish') {
        finishReason = event.finishReason;
      } else if (event.type === 'error') {
        streamError = event.error;
      }
    });

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!isActive()) {
        await reader.cancel();
        clearPendingFlush();
        return { kind: 'stale' };
      }
      parser.push(decoder.decode(value, { stream: true }));
      if (streamError) {
        await reader.cancel();
        break;
      }
    }

    parser.push(decoder.decode());
    parser.flush();
    clearPendingFlush();

    if (!isActive()) return { kind: 'stale' };

    if (streamError) {
      return { kind: 'error', content: fullContent, reasoning: fullReasoning, error: streamError };
    }

    return { kind: 'done', content: fullContent, reasoning: fullReasoning, finishReason };
  } catch (err: unknown) {
    clearPendingFlush();
    if (!isActive()) return { kind: 'stale' };

    const error = err as Error;
    if (error.name === 'AbortError') {
      return { kind: 'aborted', content: fullContent, reasoning: fullReasoning };
    }
    return {
      kind: 'error',
      content: fullContent,
      reasoning: fullReasoning,
      error: error.message || '请求失败',
    };
  }
}
