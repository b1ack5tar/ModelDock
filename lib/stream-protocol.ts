// ============================================================
// NDJSON stream protocol between /api/chat and client store
// ============================================================

export type ChatStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'finish'; finishReason?: string }
  | { type: 'error'; error: string };

export const CHAT_STREAM_CONTENT_TYPE = 'application/x-ndjson; charset=utf-8';

export function encodeStreamEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

export function createStreamLineParser(onEvent: (event: ChatStreamEvent) => void) {
  let buffer = '';

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && 'type' in parsed) {
        onEvent(parsed as ChatStreamEvent);
        return;
      }
    } catch {
      // Fall back to treating non-JSON lines as plain text for compatibility.
    }
    onEvent({ type: 'text', delta: line });
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        processLine(line);
        newlineIndex = buffer.indexOf('\n');
      }
    },
    flush() {
      if (buffer) {
        processLine(buffer);
        buffer = '';
      }
    },
  };
}

function getStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as { statusCode?: unknown; status?: unknown; cause?: unknown };
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (typeof candidate.status === 'number') return candidate.status;
  if (candidate.cause) return getStatusCode(candidate.cause);
  return undefined;
}

function extractBodyMessage(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { responseBody?: unknown; data?: unknown; cause?: unknown };

  if (candidate.data && typeof candidate.data === 'object') {
    const data = candidate.data as { error?: unknown; message?: unknown };
    if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    if (data.error && typeof data.error === 'object') {
      const nested = (data.error as { message?: unknown }).message;
      if (typeof nested === 'string' && nested.trim()) return nested.trim();
    }
    if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
  }

  if (typeof candidate.responseBody === 'string' && candidate.responseBody.trim()) {
    try {
      const parsed = JSON.parse(candidate.responseBody) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim();
      if (parsed.error && typeof parsed.error === 'object') {
        const nested = (parsed.error as { message?: unknown }).message;
        if (typeof nested === 'string' && nested.trim()) return nested.trim();
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim();
    } catch {
      // Ignore non-JSON body.
    }
  }

  if (candidate.cause) return extractBodyMessage(candidate.cause);
  return null;
}

export function formatUpstreamError(err: unknown): string {
  const statusCode = getStatusCode(err);
  const bodyMessage = extractBodyMessage(err);
  const rawMessage = err instanceof Error ? err.message : '';

  if (statusCode === 401) {
    return bodyMessage ? `身份验证失败 (401)：${bodyMessage}` : 'API Key 无效或已过期 (401)';
  }
  if (statusCode === 403) {
    return bodyMessage ? `权限不足 (403)：${bodyMessage}` : '当前 API Key 无权访问该模型 (403)';
  }
  if (statusCode === 404) {
    return bodyMessage ? `模型或接口地址不存在 (404)：${bodyMessage}` : '模型 ID 或 Base URL 不存在 (404)';
  }
  if (statusCode === 429) {
    return bodyMessage ? `请求过于频繁或额度不足 (429)：${bodyMessage}` : '请求过于频繁或账户额度不足 (429)';
  }
  if (statusCode && statusCode >= 400 && statusCode < 500) {
    return bodyMessage ? `请求参数错误 (${statusCode})：${bodyMessage}` : `请求被模型服务拒绝 (${statusCode})`;
  }
  if (statusCode && statusCode >= 500) {
    return bodyMessage ? `模型服务端异常 (${statusCode})：${bodyMessage}` : `模型服务端暂时不可用 (${statusCode})`;
  }

  if (bodyMessage) return bodyMessage;
  if (rawMessage && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(rawMessage)) {
    return '无法连接到模型服务，请检查 Base URL 与网络配置';
  }
  if (rawMessage && rawMessage.length <= 240) {
    return rawMessage;
  }
  return '模型服务暂时不可用，请检查提供商配置后重试';
}
