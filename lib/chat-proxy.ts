// ============================================================
// Server-side HTTP helpers shared by /api/chat and /api/models
// ============================================================

import { lookup } from 'node:dns/promises';
import { ChatRequestError, isBlockedIPAddress } from './chat-request';

export class PayloadTooLargeError extends Error {
  constructor() {
    super('请求体过大');
    this.name = 'PayloadTooLargeError';
  }
}

function getExpectedOrigins(request: Request): Set<string> {
  const origins = new Set<string>();

  try {
    origins.add(new URL(request.url).origin);
  } catch {
    // Ignore malformed request URL.
  }

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host')?.trim();
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();

  if (host) {
    if (forwardedProto === 'http' || forwardedProto === 'https') {
      origins.add(`${forwardedProto}://${host}`);
    } else {
      try {
        const protocol = new URL(request.url).protocol;
        origins.add(`${protocol}//${host}`);
      } catch {
        origins.add(`https://${host}`);
        origins.add(`http://${host}`);
      }
    }
  }

  const configured = process.env.ALLOWED_ORIGINS;
  if (configured) {
    for (const item of configured.split(',')) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      try {
        origins.add(new URL(trimmed).origin);
      } catch {
        // Ignore invalid configured origin.
      }
    }
  }

  return origins;
}

export function isCrossSiteRequest(request: Request): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return true;

  const origin = request.headers.get('origin');
  if (!origin) return false;

  const expectedOrigins = getExpectedOrigins(request);
  return !expectedOrigins.has(origin);
}

export async function readJsonWithLimit(request: Request, maxBytes: number): Promise<unknown> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }

  if (!request.body) {
    throw new SyntaxError('请求体为空');
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return JSON.parse(new TextDecoder().decode(merged));
}

export async function assertResolvedHostAllowed(
  baseURL: string,
  allowPrivate: boolean
): Promise<void> {
  const hostname = new URL(baseURL).hostname.replace(/^\[|\]$/g, '');
  try {
    const records = await lookup(hostname, { all: true });
    for (const record of records) {
      if (isBlockedIPAddress(record.address, allowPrivate)) {
        throw new ChatRequestError('Base URL 解析到受限的内网或元数据地址');
      }
    }
  } catch (err) {
    if (err instanceof ChatRequestError) throw err;
    // Let the upstream fetch handle transient/non-DNS resolution errors if lookup fails.
  }
}

export function extractRawReasoningDelta(rawValue: unknown): string | null {
  if (!rawValue || typeof rawValue !== 'object') return null;
  const choices = (rawValue as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;

  const first = choices[0];
  if (!first || typeof first !== 'object') return null;
  const delta = (first as { delta?: unknown }).delta;
  if (!delta || typeof delta !== 'object') return null;

  const record = delta as { reasoning_content?: unknown; reasoning?: unknown };
  if (typeof record.reasoning_content === 'string' && record.reasoning_content.length > 0) {
    return record.reasoning_content;
  }
  if (typeof record.reasoning === 'string' && record.reasoning.length > 0) {
    return record.reasoning;
  }
  return null;
}
