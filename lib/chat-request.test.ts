import { describe, expect, it } from 'vitest';
import { ChatRequestError, parseChatRequest } from './chat-request';
import { MAX_TEXT_ATTACHMENT_BYTES } from './attachments';

const baseRequest = {
  providerConfig: {
    id: 'openai',
    apiKey: 'test-key',
    baseURL: 'https://example.com/v1',
  },
  modelId: 'test-model',
};

describe('parseChatRequest attachments', () => {
  it('converts image attachments into model file parts', () => {
    const request = parseChatRequest({
      ...baseRequest,
      messages: [{
        role: 'user',
        content: '看看这张图',
        attachments: [{
          id: 'image-1',
          name: 'pixel.png',
          mediaType: 'image/png',
          size: 1,
          data: 'AA==',
        }],
      }],
    });

    expect(request.messages[0]).toMatchObject({
      role: 'user',
      content: [
        { type: 'text', text: '看看这张图' },
        {
          type: 'file',
          filename: 'pixel.png',
          mediaType: 'image/png',
          data: { type: 'data', data: 'AA==' },
        },
      ],
    });
  });

  it('rejects attachment data whose declared size does not match', () => {
    expect(() => parseChatRequest({
      ...baseRequest,
      messages: [{
        role: 'user',
        content: '',
        attachments: [{
          id: 'image-1',
          name: 'pixel.png',
          mediaType: 'image/png',
          size: 2,
          data: 'AA==',
        }],
      }],
    })).toThrow(ChatRequestError);
  });

  it('accepts a full 1 MB text attachment without hitting total content length cap', () => {
    const textBytes = Buffer.alloc(MAX_TEXT_ATTACHMENT_BYTES, 'a');
    const request = parseChatRequest({
      ...baseRequest,
      messages: [{
        role: 'user',
        content: '总结这个大文件',
        attachments: [{
          id: 'text-1',
          name: 'large.txt',
          mediaType: 'text/plain',
          size: textBytes.byteLength,
          data: textBytes.toString('base64'),
        }],
      }],
    });

    expect(request.messages).toHaveLength(1);
  });
});

describe('parseChatRequest protocols & SSRF protection', () => {
  it('clamps temperature to 1.0 for Anthropic protocol providers', () => {
    const request = parseChatRequest({
      providerConfig: {
        id: 'custom-claude',
        protocol: 'anthropic',
        apiKey: 'test-key',
        baseURL: 'https://relay.example.com/v1',
      },
      modelId: 'claude-sonnet-5',
      temperature: 1.8,
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(request.providerConfig.protocol).toBe('anthropic');
    expect(request.temperature).toBe(1);
  });

  it('blocks cloud metadata endpoints even when private URLs are allowed', () => {
    expect(() => parseChatRequest({
      ...baseRequest,
      providerConfig: {
        ...baseRequest.providerConfig,
        baseURL: 'http://169.254.169.254/latest/meta-data/',
      },
      messages: [{ role: 'user', content: 'hi' }],
    }, { allowPrivateBaseURLs: true })).toThrow(ChatRequestError);
  });

  it('blocks loopback and private IPv4/IPv6 URLs in production mode', () => {
    const blockedUrls = [
      'http://127.0.0.1:11434/v1',
      'http://localhost:11434/v1',
      'http://10.0.0.5:8000/v1',
      'http://192.168.1.20/v1',
      'http://[::1]:11434/v1',
      'http://[::ffff:127.0.0.1]:8000/v1',
    ];

    for (const baseURL of blockedUrls) {
      expect(() => parseChatRequest({
        ...baseRequest,
        providerConfig: { ...baseRequest.providerConfig, baseURL },
        messages: [{ role: 'user', content: 'hi' }],
      }, { allowPrivateBaseURLs: false })).toThrow(ChatRequestError);
    }
  });

  it('allows localhost when private base URLs are explicitly enabled', () => {
    const request = parseChatRequest({
      ...baseRequest,
      providerConfig: { ...baseRequest.providerConfig, baseURL: 'http://localhost:11434/v1' },
      messages: [{ role: 'user', content: 'hi' }],
    }, { allowPrivateBaseURLs: true });

    expect(request.providerConfig.baseURL).toBe('http://localhost:11434/v1');
  });
});
