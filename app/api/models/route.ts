// ============================================================
// POST /api/models — Discover live models & test provider connectivity
// ============================================================

import {
  ChatRequestError,
  shouldAllowPrivateBaseURLs,
  validateBaseURL,
} from '@/lib/chat-request';
import {
  assertResolvedHostAllowed,
  isCrossSiteRequest,
  PayloadTooLargeError,
  readJsonWithLimit,
} from '@/lib/chat-proxy';
import { resolveProviderProtocol } from '@/lib/constants';
import { normalizeMaxTokens } from '@/lib/model-utils';
import { formatUpstreamError } from '@/lib/stream-protocol';
import type { ModelConfig, ProviderProtocol } from '@/lib/types';

const MAX_MODELS_REQUEST_BYTES = 64 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;
const DEFAULT_DISCOVERED_MAX_TOKENS = 65_536;

// Filter out non-chat utility models returned by OpenAI's /v1/models endpoint.
const NON_CHAT_OPENAI_MODEL_PATTERN =
  /^(?:text-embedding|embedding|whisper|tts|dall-e|gpt-image|omni-moderation|text-moderation|babbage|davinci|sora|gpt-realtime|gpt-audio|gpt-transcribe|codex-mini)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseProviderPayload(raw: unknown, allowPrivate: boolean): {
  id: string;
  protocol: ProviderProtocol;
  apiKey: string;
  baseURL: string;
} {
  if (!isRecord(raw)) {
    throw new ChatRequestError('请求格式错误');
  }

  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : 'custom';
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  if (!apiKey) {
    throw new ChatRequestError('API Key 未配置');
  }

  const rawProtocol = raw.protocol;
  let protocol: ProviderProtocol;
  if (rawProtocol === undefined || rawProtocol === null || rawProtocol === '') {
    protocol = resolveProviderProtocol({ id });
  } else if (rawProtocol === 'openai' || rawProtocol === 'anthropic') {
    protocol = rawProtocol;
  } else {
    throw new ChatRequestError('提供商协议类型无效');
  }

  const baseURL = validateBaseURL(raw.baseURL, allowPrivate);
  return { id, protocol, apiKey, baseURL };
}

function buildModelsEndpoint(baseURL: string): string {
  const trimmed = baseURL.replace(/\/+$/, '');
  return `${trimmed}/models`;
}

function formatFallbackModelName(id: string): string {
  return id;
}

function extractModels(
  payload: unknown,
  protocol: ProviderProtocol,
  baseURL: string
): ModelConfig[] {
  const list = isRecord(payload) && Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload)
      ? payload
      : [];

  const isOfficialOpenAI = protocol === 'openai' && new URL(baseURL).hostname === 'api.openai.com';
  const seen = new Set<string>();
  const models: ModelConfig[] = [];

  for (const item of list) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
    const id = item.id.trim();
    if (seen.has(id)) continue;

    // Skip retired models on Anthropic / compatible endpoints.
    if (item.lifecycle === 'retired') continue;

    // Filter non-chat utility models on official OpenAI API.
    if (isOfficialOpenAI && NON_CHAT_OPENAI_MODEL_PATTERN.test(id)) continue;

    seen.add(id);

    const rawName =
      (typeof item.display_name === 'string' && item.display_name.trim())
      || (typeof item.name === 'string' && item.name.trim())
      || formatFallbackModelName(id);

    const rawMaxTokens =
      typeof item.max_output_tokens === 'number'
        ? item.max_output_tokens
        : typeof item.max_tokens === 'number'
          ? item.max_tokens
          : typeof item.max_completion_tokens === 'number'
            ? item.max_completion_tokens
            : DEFAULT_DISCOVERED_MAX_TOKENS;

    models.push({
      id,
      name: rawName,
      maxTokens: normalizeMaxTokens(rawMaxTokens, DEFAULT_DISCOVERED_MAX_TOKENS),
    });
  }

  return models;
}

export async function POST(req: Request) {
  if (isCrossSiteRequest(req)) {
    return Response.json({ error: '不允许跨站请求' }, { status: 403 });
  }

  try {
    const rawBody = await readJsonWithLimit(req, MAX_MODELS_REQUEST_BYTES);
    const allowPrivate = shouldAllowPrivateBaseURLs();
    const provider = parseProviderPayload(rawBody, allowPrivate);

    await assertResolvedHostAllowed(provider.baseURL, allowPrivate);

    const endpoint = buildModelsEndpoint(provider.baseURL);
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (provider.protocol === 'anthropic') {
      headers['x-api-key'] = provider.apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    const startedAt = Date.now();

    let upstream: Response;
    try {
      upstream = await fetch(endpoint, {
        method: 'GET',
        headers,
        signal: AbortSignal.any([req.signal, controller.signal]),
      });
    } finally {
      clearTimeout(timeoutId);
    }

    const latencyMs = Date.now() - startedAt;
    const responseText = await upstream.text();

    if (!upstream.ok) {
      const errorMessage = formatUpstreamError({
        statusCode: upstream.status,
        responseBody: responseText,
      });
      return Response.json({ error: errorMessage }, { status: 502 });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(responseText);
    } catch {
      return Response.json({ error: '上游 /models 接口返回了非 JSON 数据' }, { status: 502 });
    }

    const models = extractModels(parsed, provider.protocol, provider.baseURL);
    return Response.json({ models, latencyMs });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return Response.json({ error: err.message }, { status: 413 });
    }
    if (err instanceof ChatRequestError || err instanceof SyntaxError) {
      const message = err instanceof ChatRequestError ? err.message : '请求 JSON 格式错误';
      return Response.json({ error: message }, { status: 400 });
    }

    console.error('ModelDock models proxy error:', err);
    return Response.json({ error: formatUpstreamError(err) }, { status: 502 });
  }
}
