import { describe, expect, it } from 'vitest';
import {
  createStreamLineParser,
  encodeStreamEvent,
  formatUpstreamError,
  type ChatStreamEvent,
} from './stream-protocol';

describe('createStreamLineParser', () => {
  it('parses NDJSON events split across arbitrary chunk boundaries', () => {
    const events: ChatStreamEvent[] = [];
    const parser = createStreamLineParser((e) => events.push(e));

    const payload = encodeStreamEvent({ type: 'reasoning', delta: '思考' })
      + encodeStreamEvent({ type: 'text', delta: '你好世界' })
      + encodeStreamEvent({ type: 'finish', finishReason: 'stop' });

    parser.push(payload.slice(0, 12));
    parser.push(payload.slice(12, 40));
    parser.push(payload.slice(40));
    parser.flush();

    expect(events).toEqual([
      { type: 'reasoning', delta: '思考' },
      { type: 'text', delta: '你好世界' },
      { type: 'finish', finishReason: 'stop' },
    ]);
  });
});

describe('formatUpstreamError', () => {
  it('formats common upstream HTTP status errors clearly', () => {
    expect(formatUpstreamError({ statusCode: 401, data: { error: { message: 'Invalid key' } } }))
      .toContain('401');
    expect(formatUpstreamError({ statusCode: 429 }))
      .toContain('429');
    expect(formatUpstreamError(new Error('fetch failed ECONNREFUSED')))
      .toContain('Base URL');
  });
});
