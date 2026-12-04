import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import type {
  AppSettings,
  Conversation,
  Message,
  MessageAttachment,
  ProviderConfig,
} from '@/lib/types';
import {
  getDB,
  getConversations,
  getMessages,
  saveConversation,
  deleteConversation as dbDeleteConversation,
  saveMessage,
  deleteMessageById,
  getSettings,
} from '@/lib/db';
import {
  DEFAULT_SETTINGS,
  NEW_CONVERSATION_TITLE,
  STORAGE_KEYS,
  isNewConversationTitle,
} from '@/lib/constants';
import {
  buildApiMessages,
  buildConversationTitle,
  createTrailingReplyTrimPlan,
} from '@/lib/chat-utils';
import { streamChatCompletion } from '@/lib/chat-stream-client';
import { safeGetStorageItem, safeRemoveStorageItem, safeSetStorageItem } from '@/lib/storage';

export interface StreamingEntry {
  isStreaming: boolean;
  requestId: string;
  conversationId: string;
  content: string;
  reasoning: string;
  abortController: AbortController;
}

export interface SendMessageResult {
  started: boolean;
  error?: string;
}

interface ChatStore {
  conversations: Conversation[];
  activeConversationId: string | null;
  messages: Record<string, Message[]>;
  loadedConversations: Record<string, boolean>;
  isHydrated: boolean;
  regeneratingByConversation: Record<string, boolean>;
  streamingByConversation: Record<string, StreamingEntry>;

  hydrate: () => Promise<void>;
  createConversation: (providerId?: string, modelId?: string) => Promise<string>;
  setActiveConversation: (id: string | null) => void;
  deleteConversation: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
  updateConversationModel: (id: string, providerId: string, modelId: string) => Promise<void>;
  updateConversationSystemPrompt: (id: string, systemPrompt: string) => Promise<void>;
  loadMessages: (conversationId: string) => Promise<void>;
  sendMessage: (content: string, attachments?: MessageAttachment[]) => Promise<SendMessageResult>;
  stopStreaming: (conversationId?: string) => void;
  discardStreaming: (conversationId?: string) => void;
  regenerateLast: (conversationId?: string) => Promise<void>;
  deleteMessage: (conversationId: string, messageId: string) => Promise<void>;
  editAndResend: (conversationId: string, messageId: string, newContent: string) => Promise<SendMessageResult>;
}

const pendingLocks = new Set<string>();
const loadSequenceByConversation = new Map<string, number>();

function nextLoadSeq(conversationId: string): number {
  const next = (loadSequenceByConversation.get(conversationId) || 0) + 1;
  loadSequenceByConversation.set(conversationId, next);
  return next;
}

function saveActiveConversationId(id: string | null): void {
  if (id) safeSetStorageItem(STORAGE_KEYS.activeConversation, id);
  else safeRemoveStorageItem(STORAGE_KEYS.activeConversation);
}

function isCurrentStream(
  streamingByConversation: Record<string, StreamingEntry>,
  conversationId: string,
  requestId: string
): boolean {
  const entry = streamingByConversation[conversationId];
  return Boolean(entry && entry.isStreaming && entry.requestId === requestId);
}

function sortConversations(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
}

function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

async function resolveProviderForRequest(
  providerId: string,
  modelId: string
): Promise<{ provider: ProviderConfig; modelId: string } | { error: string }> {
  const provider = await getDB().providers.get(providerId);
  if (!provider) {
    return { error: '所选模型提供商不存在，请在设置中重新选择' };
  }
  if (!provider.apiKey.trim()) {
    return { error: `请先在设置中配置 ${provider.name || provider.id} 的 API Key` };
  }
  if (!provider.baseURL.trim()) {
    return { error: `请先在设置中配置 ${provider.name || provider.id} 的 Base URL` };
  }
  const effectiveModelId = modelId.trim() || provider.models[0]?.id?.trim() || '';
  if (!effectiveModelId) {
    return { error: `请先在设置中为 ${provider.name || provider.id} 添加至少一个模型` };
  }
  return { provider, modelId: effectiveModelId };
}

export const useChatStore = create<ChatStore>((set, get) => {
  const patchConversation = async (id: string, partial: Partial<Conversation>) => {
    const conv = await getDB().conversations.get(id);
    if (!conv) return;
    const updated = { ...conv, ...partial };
    await saveConversation(updated);
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === id ? updated : c)),
    }));
  };

  const persistAssistantMessage = async (
    conversationId: string,
    requestId: string,
    payload: {
      content: string;
      reasoning?: string;
      status?: 'error' | 'stopped';
      finishReason?: string;
    }
  ) => {
    if (!isCurrentStream(get().streamingByConversation, conversationId, requestId)) return;

    const now = Date.now();
    const msg: Message = {
      id: uuidv4(),
      conversationId,
      role: 'assistant',
      content: payload.content,
      ...(payload.reasoning ? { reasoning: payload.reasoning } : {}),
      ...(payload.status ? { status: payload.status } : {}),
      ...(payload.finishReason ? { finishReason: payload.finishReason } : {}),
      createdAt: now,
    };

    nextLoadSeq(conversationId);
    await saveMessage(msg);

    const conv = await getDB().conversations.get(conversationId);
    let updatedConv: Conversation | null = null;
    if (conv) {
      updatedConv = { ...conv, updatedAt: now };
      await saveConversation(updatedConv);
    }

    if (!isCurrentStream(get().streamingByConversation, conversationId, requestId)) return;

    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: [...(state.messages[conversationId] || []), msg],
      },
      loadedConversations: { ...state.loadedConversations, [conversationId]: true },
      streamingByConversation: omitKey(state.streamingByConversation, conversationId),
      conversations: updatedConv
        ? sortConversations(
            state.conversations.map((c) => (c.id === conversationId ? updatedConv : c))
          )
        : state.conversations,
    }));
  };

  const runAssistantStream = async (
    convId: string,
    conv: Conversation,
    provider: ProviderConfig,
    modelId: string,
    settings: AppSettings
  ) => {
    const abortController = new AbortController();
    const requestId = uuidv4();

    set((state) => ({
      streamingByConversation: {
        ...state.streamingByConversation,
        [convId]: {
          isStreaming: true,
          requestId,
          conversationId: convId,
          content: '',
          reasoning: '',
          abortController,
        },
      },
    }));

    const apiMessages = buildApiMessages(
      get().messages[convId] || [],
      conv.systemPrompt || settings.defaultSystemPrompt || DEFAULT_SETTINGS.defaultSystemPrompt
    );

    const outcome = await streamChatCompletion({
      messages: apiMessages,
      provider,
      modelId,
      settings,
      signal: abortController.signal,
      isActive: () => isCurrentStream(get().streamingByConversation, convId, requestId),
      onUpdate: (content, reasoning) => {
        set((state) => {
          const entry = state.streamingByConversation[convId];
          if (!entry || entry.requestId !== requestId || !entry.isStreaming) return state;
          if (entry.content === content && entry.reasoning === reasoning) return state;
          return {
            streamingByConversation: {
              ...state.streamingByConversation,
              [convId]: { ...entry, content, reasoning },
            },
          };
        });
      },
    });

    if (outcome.kind === 'stale') return;

    if (outcome.kind === 'aborted') {
      await persistAssistantMessage(convId, requestId, {
        content: outcome.content,
        reasoning: outcome.reasoning || undefined,
        status: 'stopped',
      });
      return;
    }

    if (outcome.kind === 'error') {
      if (outcome.content.trim()) {
        await persistAssistantMessage(convId, requestId, {
          content: `${outcome.content}\n\n> ⚠️ 生成中断：${outcome.error}`,
          reasoning: outcome.reasoning || undefined,
          status: 'stopped',
        });
      } else {
        await persistAssistantMessage(convId, requestId, {
          content: outcome.error,
          reasoning: outcome.reasoning || undefined,
          status: 'error',
        });
      }
      return;
    }

    if (!outcome.content && !outcome.reasoning) {
      await persistAssistantMessage(convId, requestId, {
        content: '模型未返回任何内容，请检查模型 ID 或提供商配置',
        status: 'error',
      });
      return;
    }

    await persistAssistantMessage(convId, requestId, {
      content: outcome.content,
      reasoning: outcome.reasoning || undefined,
      finishReason: outcome.finishReason,
    });
  };

  return {
    conversations: [],
    activeConversationId: null,
    messages: {},
    loadedConversations: {},
    isHydrated: false,
    regeneratingByConversation: {},
    streamingByConversation: {},

    hydrate: async () => {
      try {
        await getDB().initializeDefaults();
        const convos = await getConversations();
        const savedActiveId = safeGetStorageItem(STORAGE_KEYS.activeConversation);
        const activeId = savedActiveId && convos.some((c) => c.id === savedActiveId)
          ? savedActiveId
          : null;
        saveActiveConversationId(activeId);

        const initialMessages: Record<string, Message[]> = {};
        const loadedConversations: Record<string, boolean> = {};
        if (activeId) {
          const seq = nextLoadSeq(activeId);
          const msgs = await getMessages(activeId);
          if (loadSequenceByConversation.get(activeId) === seq) {
            initialMessages[activeId] = msgs;
            loadedConversations[activeId] = true;
          }
        }

        set({
          conversations: convos,
          activeConversationId: activeId,
          messages: initialMessages,
          loadedConversations,
          isHydrated: true,
        });
      } catch (err) {
        console.error('Failed to hydrate chat store:', err);
        set({ isHydrated: true });
      }
    },

    createConversation: async (providerId, modelId) => {
      const settings = await getSettings();
      const id = uuidv4();
      const now = Date.now();
      const conv: Conversation = {
        id,
        title: NEW_CONVERSATION_TITLE,
        modelId: modelId || settings?.defaultModel || DEFAULT_SETTINGS.defaultModel,
        providerId: providerId || settings?.defaultProvider || DEFAULT_SETTINGS.defaultProvider,
        systemPrompt: settings?.defaultSystemPrompt || DEFAULT_SETTINGS.defaultSystemPrompt,
        createdAt: now,
        updatedAt: now,
      };
      await saveConversation(conv);
      saveActiveConversationId(id);
      nextLoadSeq(id);
      set((state) => ({
        conversations: [conv, ...state.conversations],
        activeConversationId: id,
        messages: { ...state.messages, [id]: [] },
        loadedConversations: { ...state.loadedConversations, [id]: true },
      }));
      return id;
    },

    setActiveConversation: (id) => {
      saveActiveConversationId(id);
      set({ activeConversationId: id });
      if (id && !get().loadedConversations[id]) {
        void get().loadMessages(id);
      }
    },

    deleteConversation: async (id) => {
      get().streamingByConversation[id]?.abortController.abort();
      nextLoadSeq(id);

      set((state) => ({
        streamingByConversation: omitKey(state.streamingByConversation, id),
        regeneratingByConversation: omitKey(state.regeneratingByConversation, id),
      }));

      await dbDeleteConversation(id);
      const isActive = get().activeConversationId === id;
      if (isActive) saveActiveConversationId(null);

      set((state) => ({
        conversations: state.conversations.filter((c) => c.id !== id),
        messages: omitKey(state.messages, id),
        loadedConversations: omitKey(state.loadedConversations, id),
        activeConversationId: isActive ? null : state.activeConversationId,
      }));
    },

    renameConversation: (id, title) => patchConversation(id, { title }),
    updateConversationModel: (id, providerId, modelId) => patchConversation(id, { providerId, modelId }),
    updateConversationSystemPrompt: (id, systemPrompt) => patchConversation(id, { systemPrompt }),

    loadMessages: async (conversationId) => {
      const seq = nextLoadSeq(conversationId);
      const msgs = await getMessages(conversationId);
      if (loadSequenceByConversation.get(conversationId) !== seq) return;
      if (get().streamingByConversation[conversationId]?.isStreaming) return;

      set((state) => ({
        messages: { ...state.messages, [conversationId]: msgs },
        loadedConversations: { ...state.loadedConversations, [conversationId]: true },
      }));
    },

    sendMessage: async (content, attachments = []) => {
      const initialConvId = get().activeConversationId;
      const lockKey = initialConvId || '__new_conversation__';

      if (
        pendingLocks.has(lockKey)
        || (initialConvId && get().streamingByConversation[initialConvId]?.isStreaming)
      ) {
        return { started: false };
      }

      pendingLocks.add(lockKey);
      let convId = initialConvId;

      try {
        const settings = (await getSettings()) || DEFAULT_SETTINGS;
        const existingConv = convId ? await getDB().conversations.get(convId) : undefined;

        const targetProviderId = existingConv?.providerId || settings.defaultProvider;
        const targetModelId = existingConv?.modelId || settings.defaultModel;
        const resolved = await resolveProviderForRequest(targetProviderId, targetModelId);
        if ('error' in resolved) {
          return { started: false, error: resolved.error };
        }

        if (!convId || !existingConv) {
          convId = await get().createConversation(resolved.provider.id, resolved.modelId);
          pendingLocks.add(convId);
        } else if (!get().loadedConversations[convId]) {
          await get().loadMessages(convId);
        }

        const conv = await getDB().conversations.get(convId);
        if (!conv) return { started: false, error: '对话不存在' };

        const priorMessages = get().messages[convId] || [];
        const now = Date.now();
        const userMsg: Message = {
          id: uuidv4(),
          conversationId: convId,
          role: 'user',
          content,
          ...(attachments.length ? { attachments } : {}),
          createdAt: now,
        };

        const updatedConv: Conversation = {
          ...conv,
          title: priorMessages.length === 0 && isNewConversationTitle(conv.title)
            ? buildConversationTitle(content, attachments)
            : conv.title,
          updatedAt: now,
        };

        nextLoadSeq(convId);
        await Promise.all([saveConversation(updatedConv), saveMessage(userMsg)]);

        set((state) => ({
          conversations: sortConversations(
            state.conversations.map((c) => (c.id === convId ? updatedConv : c))
          ),
          messages: {
            ...state.messages,
            [convId!]: [...(state.messages[convId!] || []), userMsg],
          },
          loadedConversations: { ...state.loadedConversations, [convId!]: true },
        }));

        const streamPromise = runAssistantStream(
          convId,
          updatedConv,
          resolved.provider,
          resolved.modelId,
          settings
        );
        pendingLocks.delete(lockKey);
        if (convId) pendingLocks.delete(convId);

        await streamPromise;
        return { started: true };
      } finally {
        pendingLocks.delete(lockKey);
        if (convId) pendingLocks.delete(convId);
      }
    },

    stopStreaming: (conversationId) => {
      const targetId = conversationId ?? get().activeConversationId;
      if (!targetId) return;
      get().streamingByConversation[targetId]?.abortController.abort();
    },

    discardStreaming: (conversationId) => {
      const streams = get().streamingByConversation;
      if (conversationId) {
        streams[conversationId]?.abortController.abort();
        set((state) => ({
          streamingByConversation: omitKey(state.streamingByConversation, conversationId),
        }));
        return;
      }

      for (const entry of Object.values(streams)) {
        entry.abortController.abort();
      }
      set({ streamingByConversation: {} });
    },

    regenerateLast: async (conversationId) => {
      const convId = conversationId ?? get().activeConversationId;
      if (
        !convId
        || pendingLocks.has(convId)
        || get().streamingByConversation[convId]?.isStreaming
        || get().regeneratingByConversation[convId]
      ) {
        return;
      }

      pendingLocks.add(convId);
      set((state) => ({
        regeneratingByConversation: { ...state.regeneratingByConversation, [convId]: true },
      }));

      try {
        if (!get().loadedConversations[convId]) {
          await get().loadMessages(convId);
        }

        const conv = await getDB().conversations.get(convId);
        if (!conv) return;

        const settings = (await getSettings()) || DEFAULT_SETTINGS;
        const resolved = await resolveProviderForRequest(
          conv.providerId || settings.defaultProvider,
          conv.modelId || settings.defaultModel
        );
        if ('error' in resolved) {
          throw new Error(resolved.error);
        }

        const plan = createTrailingReplyTrimPlan(get().messages[convId] || []);
        if (!plan) return;

        nextLoadSeq(convId);
        if (plan.messageIdsToDelete.length > 0) {
          await getDB().messages.bulkDelete(plan.messageIdsToDelete);
          set((state) => ({
            messages: { ...state.messages, [convId]: plan.retainedMessages },
          }));
        }

        const streamPromise = runAssistantStream(
          convId,
          conv,
          resolved.provider,
          resolved.modelId,
          settings
        );
        pendingLocks.delete(convId);
        await streamPromise;
      } finally {
        pendingLocks.delete(convId);
        set((state) => ({
          regeneratingByConversation: omitKey(state.regeneratingByConversation, convId),
        }));
      }
    },

    deleteMessage: async (conversationId, messageId) => {
      if (get().streamingByConversation[conversationId]?.isStreaming) return;
      nextLoadSeq(conversationId);
      await deleteMessageById(messageId);
      set((state) => ({
        messages: {
          ...state.messages,
          [conversationId]: (state.messages[conversationId] || []).filter((m) => m.id !== messageId),
        },
      }));
    },

    editAndResend: async (conversationId, messageId, newContent) => {
      const trimmed = newContent.trim();
      if (
        !conversationId
        || pendingLocks.has(conversationId)
        || get().streamingByConversation[conversationId]?.isStreaming
      ) {
        return { started: false };
      }

      pendingLocks.add(conversationId);
      try {
        if (!get().loadedConversations[conversationId]) {
          await get().loadMessages(conversationId);
        }

        const msgs = get().messages[conversationId] || [];
        const targetIndex = msgs.findIndex((m) => m.id === messageId && m.role === 'user');
        if (targetIndex < 0) return { started: false, error: '消息不存在' };

        const targetMsg = msgs[targetIndex];
        if (!trimmed && !targetMsg.attachments?.length) {
          return { started: false, error: '消息内容不能为空' };
        }

        const conv = await getDB().conversations.get(conversationId);
        if (!conv) return { started: false, error: '对话不存在' };

        const settings = (await getSettings()) || DEFAULT_SETTINGS;
        const resolved = await resolveProviderForRequest(
          conv.providerId || settings.defaultProvider,
          conv.modelId || settings.defaultModel
        );
        if ('error' in resolved) {
          return { started: false, error: resolved.error };
        }

        const updatedMsg: Message = { ...targetMsg, content: trimmed };
        const retained = [...msgs.slice(0, targetIndex), updatedMsg];
        const idsToDelete = msgs.slice(targetIndex + 1).map((m) => m.id);

        nextLoadSeq(conversationId);
        await saveMessage(updatedMsg);
        if (idsToDelete.length > 0) {
          await getDB().messages.bulkDelete(idsToDelete);
        }

        set((state) => ({
          messages: { ...state.messages, [conversationId]: retained },
        }));

        const streamPromise = runAssistantStream(
          conversationId,
          conv,
          resolved.provider,
          resolved.modelId,
          settings
        );
        pendingLocks.delete(conversationId);
        await streamPromise;
        return { started: true };
      } finally {
        pendingLocks.delete(conversationId);
      }
    },
  };
});
