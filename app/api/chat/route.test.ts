import { describe, expect, it } from 'vitest';
import { extractRawReasoningDelta, isCrossSiteRequest } from '@/lib/chat-proxy';
import { POST } from './route';

describe('isCrossSiteRequest', () => {
  it('allows requests behind a reverse proxy matching X-Forwarded-Host and X-Forwarded-Proto', () => {
    const req = new Request('http://127.0.0.1:3000/api/chat', {
      method: 'POST',
      headers: {
        origin: 'https://chat.example.com',
        'x-forwarded-host': 'chat.example.com',
        'x-forwarded-proto': 'https',
        'sec-fetch-site': 'same-origin',
      },
    });

    expect(isCrossSiteRequest(req)).toBe(false);
  });

  it('blocks requests explicitly marked cross-site or with mismatched origin', () => {
    const crossSiteReq = new Request('https://chat.example.com/api/chat', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example.com',
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(isCrossSiteRequest(crossSiteReq)).toBe(true);

    const mismatchedOrigin = new Request('http://127.0.0.1:3000/api/chat', {
      method: 'POST',
      headers: {
        origin: 'https://other.example.com',
        'x-forwarded-host': 'chat.example.com',
        'x-forwarded-proto': 'https',
      },
    });
    expect(isCrossSiteRequest(mismatchedOrigin)).toBe(true);
  });
});

describe('extractRawReasoningDelta', () => {
  it('extracts reasoning_content from DeepSeek/OpenAI-compatible raw SSE chunks', () => {
    expect(
      extractRawReasoningDelta({
        choices: [{ delta: { reasoning_content: '逐步推导中…', content: null } }],
      })
    ).toBe('逐步推导中…');

    expect(
      extractRawReasoningDelta({
        choices: [{ delta: { content: '正文' } }],
      })
    ).toBeNull();
  });
});

describe('POST /api/chat payload size enforcement', () => {
  it('rejects requests whose actual streamed body exceeds 24 MB even without Content-Length', async () => {
    const chunk = new Uint8Array(5 * 1024 * 1024);
    let sent = 0;
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 5) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });

    const req = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      body: oversizedStream,
      // @ts-expect-error Node fetch requires duplex for ReadableStream request bodies.
      duplex: 'half',
    });

    const response = await POST(req);
    expect(response.status).toBe(413);
  });
});
