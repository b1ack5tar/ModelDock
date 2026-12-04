import { describe, expect, it } from 'vitest';
import {
  buildApiMessages,
  buildConversationTitle,
  createTrailingReplyTrimPlan,
} from './chat-utils';
import type { Message } from './types';

function message(id: string, role: Message['role'], content: string, extra?: Partial<Message>): Message {
  return {
    id,
    role,
    content,
    conversationId: 'conversation-1',
    createdAt: 1,
    ...extra,
  };
}

describe('createTrailingReplyTrimPlan', () => {
  it('retains the latest user turn intact and removes only trailing assistant replies', () => {
    const messages = [
      message('user-1', 'user', 'first question'),
      message('assistant-1', 'assistant', 'first answer'),
      message('user-2', 'user', 'second question'),
      message('assistant-2', 'assistant', 'second answer'),
    ];

    expect(createTrailingReplyTrimPlan(messages)).toEqual({
      retainedMessages: messages.slice(0, 3),
      messageIdsToDelete: ['assistant-2'],
    });
  });

  it('returns null when there is no user message', () => {
    expect(createTrailingReplyTrimPlan([
      message('assistant-1', 'assistant', 'answer'),
    ])).toBeNull();
  });

  it('preserves user attachments on a single-turn conversation without emptying it', () => {
    const userMessage: Message = {
      ...message('user-1', 'user', ''),
      attachments: [{
        id: 'attachment-1',
        name: 'notes.txt',
        mediaType: 'text/plain',
        size: 5,
        data: 'aGVsbG8=',
      }],
    };

    expect(createTrailingReplyTrimPlan([userMessage, message('assistant-1', 'assistant', 'answer')]))
      .toEqual({
        retainedMessages: [userMessage],
        messageIdsToDelete: ['assistant-1'],
      });
  });
});

describe('buildConversationTitle', () => {
  it('normalizes whitespace and appends ellipsis when truncating attachment filenames', () => {
    const longFileName = `${'a'.repeat(55)}.png`;
    expect(buildConversationTitle('', [{
      id: 'att-1',
      name: longFileName,
      mediaType: 'image/png',
      size: 1,
      data: 'AA==',
    }])).toBe(`${'a'.repeat(50)}...`);

    expect(buildConversationTitle('第一行\n  第二行')).toBe('第一行 第二行');
  });
});

describe('buildApiMessages', () => {
  it('excludes error messages and empty assistant turns from prompt history', () => {
    const payload = buildApiMessages([
      message('u1', 'user', '你好'),
      message('a1', 'assistant', 'API Key 无效', { status: 'error' }),
      message('a2', 'assistant', '', { status: 'stopped' }),
      message('u2', 'user', '再试一次'),
    ], 'system prompt');

    expect(payload).toEqual([
      { role: 'system', content: 'system prompt' },
      { role: 'user', content: '你好' },
      { role: 'user', content: '再试一次' },
    ]);
  });

  it('keeps newest attachments within byte budget and summarizes older omitted ones', () => {
    const bigAttachment = (id: string, name: string) => ({
      id,
      name,
      mediaType: 'image/png',
      size: 100,
      data: 'AA==',
    });

    const payload = buildApiMessages([
      message('u1', 'user', '旧图片', { attachments: [bigAttachment('1', 'old.png')] }),
      message('a1', 'assistant', '收到'),
      message('u2', 'user', '新图片', { attachments: [bigAttachment('2', 'new.png')] }),
    ], 'sys', { maxAttachmentBytes: 120 });

    expect(payload[1]).toEqual({
      role: 'user',
      content: '旧图片\n\n[较早附件已因体积限制省略：old.png]',
    });
    expect(payload[3]).toMatchObject({
      role: 'user',
      content: '新图片',
      attachments: [expect.objectContaining({ name: 'new.png' })],
    });
  });
});
