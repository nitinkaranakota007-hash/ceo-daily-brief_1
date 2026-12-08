import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bot,
  Copy,
  ExternalLink,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import type { AiConversation, AiMessage, AuthUser } from '../types/brief';
import { apiFetch, parseJsonResponse } from '../utils/api';

interface AskAiViewProps {
  currentUser: AuthUser;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
  onInspectTask?: (taskId: string) => void;
}

const SUGGESTED_PROMPTS = [
  'What requires my attention today?',
  'Which tasks are currently overdue or at risk?',
  'Who has the highest workload and capacity utilization?',
  'Summarise all pending executive approvals.',
  'Which tasks are blocked by task dependencies?',
  'Give me a summary of our current project status.',
];

export function AskAiView({ currentUser, onNotify, onInspectTask }: AskAiViewProps) {
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [inputContent, setInputContent] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const loadConversations = useCallback(async (selectId?: string) => {
    setIsLoadingList(true);
    setError(null);
    try {
      const res = await apiFetch('/api/ai/conversations');
      const data = await parseJsonResponse<{ conversations?: AiConversation[]; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load AI conversations.');
      const list = data.conversations ?? [];
      setConversations(list);

      if (list.length > 0) {
        const targetId = selectId || activeConversationId || list[0].id;
        setActiveConversationId(targetId);
        const match = list.find((c) => c.id === targetId) ?? list[0];
        setMessages(match.messages ?? []);
      } else {
        // Automatically create initial conversation
        await handleNewConversation(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversations.');
    } finally {
      setIsLoadingList(false);
    }
  }, [activeConversationId]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const handleNewConversation = async (notifySuccess = true) => {
    try {
      const res = await apiFetch('/api/ai/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'New Executive Consultation' }),
      });
      const data = await parseJsonResponse<{ conversation?: AiConversation; error?: string }>(res);
      if (!res.ok || !data.conversation) {
        throw new Error(data.error || 'Failed to create conversation.');
      }
      setConversations((prev) => [data.conversation!, ...prev]);
      setActiveConversationId(data.conversation.id);
      setMessages([]);
      if (notifySuccess) onNotify('success', 'Started new AI consultation.');
      inputRef.current?.focus();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to create conversation.');
    }
  };

  const handleSelectConversation = async (convId: string) => {
    if (convId === activeConversationId) return;
    setActiveConversationId(convId);
    const found = conversations.find((c) => c.id === convId);
    if (found) {
      setMessages(found.messages ?? []);
    } else {
      setIsLoadingMessages(true);
      try {
        const res = await apiFetch(`/api/ai/conversations/${encodeURIComponent(convId)}/messages`);
        const data = await parseJsonResponse<{ messages?: AiMessage[]; error?: string }>(res);
        if (res.ok) setMessages(data.messages ?? []);
      } finally {
        setIsLoadingMessages(false);
      }
    }
  };

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend ?? inputContent).trim();
    if (!text || isSending || !activeConversationId) return;

    setInputContent('');
    setIsSending(true);
    setError(null);

    const tempUserMsg: AiMessage = {
      id: `tmp-user-${Date.now()}`,
      conversationId: activeConversationId,
      role: 'user',
      content: text,
      citedTaskIds: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    try {
      const res = await apiFetch(
        `/api/ai/conversations/${encodeURIComponent(activeConversationId)}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: text }),
        },
      );
      const data = await parseJsonResponse<{
        userMessage?: AiMessage;
        assistantMessage?: AiMessage;
        error?: string;
      }>(res);

      if (!res.ok || !data.assistantMessage) {
        throw new Error(data.error || 'Failed to get AI response.');
      }

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempUserMsg.id),
        data.userMessage ?? tempUserMsg,
        data.assistantMessage!,
      ]);

      // Update conversations list title/updatedAt
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversationId
            ? {
                ...c,
                updatedAt: new Date().toISOString(),
                title: c.title === 'New Executive Consultation' ? text.slice(0, 35) : c.title,
              }
            : c,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message to Groq AI.');
      setMessages((prev) => prev.filter((m) => m.id !== tempUserMsg.id));
      setInputContent(text);
    } finally {
      setIsSending(false);
    }
  };

  const activeConv = conversations.find((c) => c.id === activeConversationId);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-[16px] h-[calc(100vh-100px)] min-h-[580px]">
      {/* Conversations Sidebar (Left 4 cols) */}
      <aside className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px] h-full overflow-hidden">
        <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
          <div className="flex items-center gap-[8px]">
            <Sparkles className="w-[17px] h-[17px] text-primary" aria-hidden="true" />
            <h2 className="font-headline text-[16px] font-semibold text-on-surface">
              Ask Your Workspace AI
            </h2>
          </div>

          <button
            type="button"
            onClick={() => void handleNewConversation(true)}
            className="inline-flex items-center gap-[5px] px-[10px] py-[6px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] font-semibold hover:bg-primary-container"
          >
            <Plus className="w-[14px] h-[14px]" aria-hidden="true" />
            <span>New Chat</span>
          </button>
        </header>

        {isLoadingList ? (
          <div className="py-[32px] font-mono text-[12px] text-outline text-center">
            Loading conversations...
          </div>
        ) : conversations.length === 0 ? (
          <div className="py-[32px] text-center text-[13px] text-on-surface-variant">
            No active conversations. Click New Chat above.
          </div>
        ) : (
          <div className="flex flex-col gap-[6px] overflow-y-auto flex-1 pr-[2px]">
            {conversations.map((conv) => {
              const active = conv.id === activeConversationId;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => void handleSelectConversation(conv.id)}
                  className={`w-full text-left p-[10px] rounded-[6px] border transition-colors flex flex-col gap-[3px] ${
                    active
                      ? 'bg-primary/15 border-primary text-on-surface'
                      : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
                  }`}
                >
                  <div className="font-title text-[13px] font-semibold truncate">
                    {conv.title}
                  </div>
                  <div className="font-mono text-[11px] text-outline flex items-center justify-between">
                    <span>{new Date(conv.updatedAt || conv.createdAt).toLocaleDateString()}</span>
                    <span>{conv.id}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Main Chat Area (Right 8 cols) */}
      <section className="lg:col-span-8 bg-surface-container border border-outline-variant rounded-[8px] flex flex-col h-full overflow-hidden">
        <header className="px-[16px] py-[12px] border-b border-outline-variant bg-surface-container-lowest flex items-center justify-between gap-[12px]">
          <div className="flex items-center gap-[8px] min-w-0">
            <MessageSquare className="w-[16px] h-[16px] text-primary shrink-0" aria-hidden="true" />
            <span className="font-headline text-[15px] font-semibold text-on-surface truncate">
              {activeConv?.title ?? 'Workspace Intelligence Consultation'}
            </span>
          </div>

          <span className="font-mono text-[11px] text-outline uppercase tracking-[0.4px] shrink-0">
            Role: {currentUser.role.toUpperCase()}
          </span>
        </header>

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto p-[16px] flex flex-col gap-[14px]">
          {messages.length === 0 && !isLoadingMessages ? (
            <div className="my-auto py-[32px] text-center flex flex-col items-center gap-[14px]">
              <div className="p-[12px] rounded-full bg-primary/10 text-primary">
                <Bot className="w-[28px] h-[28px]" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-[4px] max-w-[480px]">
                <h3 className="font-title text-[16px] font-semibold text-on-surface">
                  How can I assist your executive decisions today?
                </h3>
                <p className="text-[13px] text-on-surface-variant">
                  Ask questions grounded in actual workspace tasks, workloads, project dependencies, and executive decisions.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-[8px] w-full max-w-[560px] pt-[8px]">
                {SUGGESTED_PROMPTS.map((promptText, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => void handleSendMessage(promptText)}
                    className="p-[10px] rounded-[6px] bg-surface-container-lowest border border-outline-variant text-left text-[12px] text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors"
                  >
                    {promptText}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => {
              const isUser = m.role === 'user';
              return (
                <div
                  key={m.id}
                  className={`flex items-start gap-[10px] max-w-[85%] ${
                    isUser ? 'ml-auto flex-row-reverse' : 'mr-auto'
                  }`}
                >
                  <div
                    className={`w-[32px] h-[32px] rounded-full flex items-center justify-center shrink-0 ${
                      isUser
                        ? 'bg-primary text-on-primary font-label text-[12px] font-semibold'
                        : 'bg-surface-container-high text-primary border border-outline-variant'
                    }`}
                  >
                    {isUser ? <User className="w-[15px] h-[15px]" /> : <Bot className="w-[15px] h-[15px]" />}
                  </div>

                  <div
                    className={`flex flex-col gap-[6px] p-[12px] rounded-[8px] text-[13px] leading-[20px] ${
                      isUser
                        ? 'bg-primary text-on-primary rounded-tr-none'
                        : 'bg-surface-container-lowest text-on-surface border border-outline-variant rounded-tl-none'
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{m.content}</div>

                    {!isUser && m.citedTaskIds && m.citedTaskIds.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-[6px] pt-[8px] border-t border-outline-variant/60 text-[11px]">
                        <span className="text-outline">Cited Tasks:</span>
                        {m.citedTaskIds.map((tid) => (
                          <button
                            key={tid}
                            type="button"
                            onClick={() => onInspectTask?.(tid)}
                            className="inline-flex items-center gap-[3px] px-[6px] py-[2px] rounded-[4px] bg-surface-container text-primary border border-outline-variant font-mono hover:bg-surface-bright"
                          >
                            <span>{tid}</span>
                            <ExternalLink className="w-[11px] h-[11px]" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-[8px] text-[10px] opacity-75 pt-[4px]">
                      <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(m.content);
                          onNotify('success', 'Copied message to clipboard.');
                        }}
                        className="inline-flex items-center gap-[3px] hover:underline"
                      >
                        <Copy className="w-[11px] h-[11px]" />
                        <span>Copy</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {isSending ? (
            <div className="flex items-center gap-[10px] mr-auto">
              <div className="w-[32px] h-[32px] rounded-full bg-surface-container-high text-primary border border-outline-variant flex items-center justify-center shrink-0">
                <Bot className="w-[15px] h-[15px]" />
              </div>
              <div className="bg-surface-container-lowest border border-outline-variant px-[14px] py-[10px] rounded-[8px] text-[13px] text-outline flex items-center gap-[8px]">
                <RefreshCw className="w-[14px] h-[14px] animate-spin text-primary" />
                <span>Analyzing workspace records and compiling executive response...</span>
              </div>
            </div>
          ) : null}

          <div ref={messagesEndRef} />
        </div>

        {error ? (
          <div
            role="alert"
            className="mx-[16px] mb-[12px] bg-error-container text-on-error-container border border-error/30 rounded-[6px] p-[10px] text-[12px]"
          >
            {error}
          </div>
        ) : null}

        {/* Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendMessage();
          }}
          className="p-[12px] border-t border-outline-variant bg-surface-container-lowest flex items-end gap-[10px]"
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={inputContent}
            onChange={(e) => setInputContent(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSendMessage();
              }
            }}
            placeholder="Ask anything about workspace tasks, workloads, deadlines, or risks..."
            aria-label="Ask Workspace AI message input"
            className="flex-1 resize-none rounded-[6px] bg-surface-container text-on-surface border border-outline-variant px-[12px] py-[9px] text-[13px] focus:border-primary focus:outline-none max-h-[120px]"
          />

          <button
            type="submit"
            disabled={isSending || !inputContent.trim()}
            className="inline-flex items-center justify-center p-[10px] rounded-[6px] bg-primary text-on-primary hover:bg-primary-container disabled:opacity-40 shrink-0"
            aria-label="Send message"
          >
            <Send className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>
        </form>
      </section>
    </div>
  );
}
