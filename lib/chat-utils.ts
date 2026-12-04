import { NEW_CONVERSATION_TITLE } from './constants';
import type { Message, MessageAttachment } from './types';

export interface RegenerationTrimPlan {
  retainedMessages: Message[];
  messageIdsToDelete: string[];
}

export interface ApiMessagePayload {
  role: 'system' | 'user' | 'assistant';
  content: string;
  attachments?: MessageAttachment[];
}

const MAX_HISTORY_MESSAGES = 199;
// 14 MB raw bytes ≈ 18.7 MB base64, safely under the 24 MB /api/chat payload cap.
const MAX_HISTORY_ATTACHMENT_BYTES = 14 * 1024 * 1024;
const MAX_TITLE_LENGTH = 50;

/**
 * Keeps the latest user turn intact (including its ID, timestamp, and attachments)
 * and marks only trailing assistant messages for deletion before re-streaming.
 */
export function createTrailingReplyTrimPlan(messages: Message[]): RegenerationTrimPlan | null {
  const lastUserIndex = messages.findLastIndex((message) => message.role === 'user');
  if (lastUserIndex < 0) return null;

  return {
    retainedMessages: messages.slice(0, lastUserIndex + 1),
    messageIdsToDelete: messages.slice(lastUserIndex + 1).map((message) => message.id),
  };
}

export function buildConversationTitle(
  content: string,
  attachments?: MessageAttachment[]
): string {
  const normalizedContent = content.replace(/\s+/g, ' ').trim();
  const source = normalizedContent || attachments?.[0]?.name?.trim() || NEW_CONVERSATION_TITLE;
  if (source.length <= MAX_TITLE_LENGTH) return source;
  return `${source.slice(0, MAX_TITLE_LENGTH)}...`;
}

export function buildApiMessages(
  messages: Message[],
  systemPrompt: string,
  options?: {
    maxMessages?: number;
    maxAttachmentBytes?: number;
  }
): ApiMessagePayload[] {
  const maxMessages = options?.maxMessages ?? MAX_HISTORY_MESSAGES;
  const maxAttachmentBytes = options?.maxAttachmentBytes ?? MAX_HISTORY_ATTACHMENT_BYTES;

  // Exclude error banners and empty assistant turns so they never pollute LLM context.
  const eligible = messages.filter((msg) => {
    if (msg.status === 'error') return false;
    if (msg.role === 'assistant') return msg.content.trim().length > 0;
    return msg.content.length > 0 || Boolean(msg.attachments?.length);
  });

  const windowed = eligible.slice(-maxMessages);

  // Allocate attachment budget from newest messages backwards so recent files are preserved.
  const includeAttachments = new Array<boolean>(windowed.length).fill(false);
  let remainingBytes = maxAttachmentBytes;

  for (let i = windowed.length - 1; i >= 0; i -= 1) {
    const msg = windowed[i];
    if (msg.role !== 'user' || !msg.attachments?.length) continue;
    const msgBytes = msg.attachments.reduce((sum, item) => sum + item.size, 0);
    if (msgBytes <= remainingBytes) {
      includeAttachments[i] = true;
      remainingBytes -= msgBytes;
    }
  }

  const dialogPayload: ApiMessagePayload[] = windowed.map((msg, index) => {
    if (msg.role !== 'user' || !msg.attachments?.length) {
      return { role: msg.role, content: msg.content };
    }

    if (includeAttachments[index]) {
      return {
        role: 'user',
        content: msg.content,
        attachments: msg.attachments,
      };
    }

    const names = msg.attachments.map((item) => item.name).join('、');
    const note = `[较早附件已因体积限制省略：${names}]`;
    return {
      role: 'user',
      content: msg.content ? `${msg.content}\n\n${note}` : note,
    };
  });

  return [
    { role: 'system', content: systemPrompt },
    ...dialogPayload,
  ];
}
