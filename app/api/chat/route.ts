// ============================================================
// POST /api/chat — NDJSON streaming proxy to LLM providers
// ============================================================

import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { streamText } from 'ai';
import {
  ChatRequestError,
  parseChatRequest,
  shouldAllowPrivateBaseURLs,
} from '@/lib/chat-request';
import {
  assertResolvedHostAllowed,
  extractRawReasoningDelta,
  isCrossSiteRequest,
  PayloadTooLargeError,
  readJsonWithLimit,
} from '@/lib/chat-proxy';
import {
  CHAT_STREAM_CONTENT_TYPE,
  encodeStreamEvent,
  formatUpstreamError,
} from '@/lib/stream-protocol';

const MAX_REQUEST_BYTES = 24 * 1024 * 1024;

function isOpenAIGpt6Model(providerId: string, baseURL: string, modelId: string): boolean {
  const isOfficialOpenAI = providerId === 'openai' || new URL(baseURL).hostname === 'api.openai.com';
  return isOfficialOpenAI && /^gpt-6(\b|[.-])/i.test(modelId);
}

export async function POST(req: Request) {
  if (isCrossSiteRequest(req)) {
    return Response.json({ error: '不允许跨站请求' }, { status: 403 });
  }

  try {
    const rawBody = await readJsonWithLimit(req, MAX_REQUEST_BYTES);
    const allowPrivate = shouldAllowPrivateBaseURLs();
    const request = parseChatRequest(rawBody, { allowPrivateBaseURLs: allowPrivate });
    const { providerConfig } = request;

    await assertResolvedHostAllowed(providerConfig.baseURL, allowPrivate);

    const isAnthropic = providerConfig.protocol === 'anthropic';
    const model = isAnthropic
      ? createAnthropic({
          apiKey: providerConfig.apiKey,
          baseURL: providerConfig.baseURL,
        })(request.modelId)
      : createOpenAI({
          apiKey: providerConfig.apiKey,
          baseURL: providerConfig.baseURL,
        }).chat(request.modelId);

    const forceOpenAIReasoning = !isAnthropic
      && isOpenAIGpt6Model(providerConfig.id, providerConfig.baseURL, request.modelId);

    const result = streamText({
      model,
      messages: request.messages,
      ...(request.instructions ? { instructions: request.instructions } : {}),
      temperature: request.temperature,
      maxOutputTokens: request.maxOutputTokens,
      abortSignal: req.signal,
      includeRawChunks: !isAnthropic,
      ...(forceOpenAIReasoning
        ? { providerOptions: { openai: { forceReasoning: true } } }
        : {}),
      onError: ({ error }) => {
        console.error('ModelDock upstream stream error:', error);
      },
    });

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (payload: Parameters<typeof encodeStreamEvent>[0]) => {
          controller.enqueue(encoder.encode(encodeStreamEvent(payload)));
        };

        let receivedNativeReasoning = false;

        try {
          for await (const part of result.fullStream) {
            if (req.signal.aborted) break;

            if (part.type === 'text-delta') {
              if (part.text) send({ type: 'text', delta: part.text });
            } else if (part.type === 'reasoning-delta') {
              if (part.text) {
                receivedNativeReasoning = true;
                send({ type: 'reasoning', delta: part.text });
              }
            } else if (part.type === 'raw' && !receivedNativeReasoning) {
              const rawReasoning = extractRawReasoningDelta(part.rawValue);
              if (rawReasoning) {
                send({ type: 'reasoning', delta: rawReasoning });
              }
            } else if (part.type === 'error') {
              send({ type: 'error', error: formatUpstreamError(part.error) });
            } else if (part.type === 'finish') {
              send({ type: 'finish', finishReason: part.finishReason });
            }
          }
        } catch (err) {
          if (!req.signal.aborted) {
            console.error('ModelDock stream iteration error:', err);
            send({ type: 'error', error: formatUpstreamError(err) });
          }
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': CHAT_STREAM_CONTENT_TYPE,
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return Response.json({ error: err.message }, { status: 413 });
    }
    if (err instanceof ChatRequestError || err instanceof SyntaxError) {
      const message = err instanceof ChatRequestError ? err.message : '请求 JSON 格式错误';
      return Response.json({ error: message }, { status: 400 });
    }

    console.error('ModelDock chat proxy error:', err);
    return Response.json({ error: formatUpstreamError(err) }, { status: 502 });
  }
}
