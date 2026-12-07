import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { SessionUser } from '../types/vectra';
import type { NavTab } from './Sidebar';
import { AssistantMarkdown } from './AssistantMarkdown';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
}

interface AiAssistantWidgetProps {
  open: boolean;
  onClose: () => void;
  user: SessionUser;
  authToken: string;
  activeTab: NavTab;
  selectedVehicleId?: string;
}

const MANAGER_PROMPTS = [
  'Which aged vehicles need immediate review?',
  'Summarise pending recovery plans across branches',
  'Compare recovery strategies for my highest-risk vehicle',
];

const EMPLOYEE_PROMPTS = [
  'Which vehicles in my store need a recovery plan?',
  'Help me pick the best strategy & destination store to submit',
  'Search parts stock available for repairs in my store',
];

export function AiAssistantWidget({
  open,
  onClose,
  user,
  authToken,
  activeTab,
  selectedVehicleId,
}: AiAssistantWidgetProps) {
  const isManager = user.role === 'MANAGER';
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, loading]);

  const sendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    setErrorMsg(null);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          activeTab,
          selectedVehicleId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'AI Assistant could not respond.');
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: String(data.reply ?? ''),
        toolsUsed: Array.isArray(data.toolsUsed)
          ? (data.toolsUsed as string[])
          : undefined,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to reach AI Assistant.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  const starterPrompts = isManager ? MANAGER_PROMPTS : EMPLOYEE_PROMPTS;

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
          role="dialog"
          aria-modal="true"
          aria-label="VECTRA AI Assistant"
        >
          <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-[#0B1742] px-5 py-4 text-white">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                  <h2 className="text-sm font-bold tracking-tight">
                    VECTRA AI Assistant
                  </h2>
                </div>
                <p className="mt-1 text-[11px] text-sky-100/85">
                  {isManager
                    ? 'Manager Copilot · Full organisation scope'
                    : `Employee Field Copilot · Scoped to ${
                        user.assignedStoreIds.join(', ') || 'assigned stores'
                      }`}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([]);
                      setErrorMsg(null);
                    }}
                    title="Clear conversation"
                    aria-label="Clear conversation"
                    className="rounded-lg p-1.5 text-sky-100 hover:bg-white/10"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close AI Assistant"
                  className="rounded-lg p-1.5 text-sky-100 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Messages Well */}
            <div
              ref={scrollRef}
              className="flex-1 space-y-4 overflow-y-auto bg-[#FAF9F5] p-4 text-xs"
            >
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex items-center gap-2 font-bold text-[#0B1742]">
                      <MessageSquare className="h-4 w-4 text-[#1D4ED8]" />
                      Ask anything about your live fleet or recovery plans
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-600">
                      {isManager
                        ? 'I inspect live store inventory, financial recovery strategies, parts availability, and pending employee submissions across your organisation.'
                        : 'I inspect vehicles in your assigned stores, check diagnostic signals and parts stock, and help prepare recovery plans for Manager review.'}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Suggested Prompts
                    </div>
                    {starterPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendPrompt(prompt)}
                        className="block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left font-medium text-[#0B1742] transition-colors hover:border-[#1D4ED8] hover:bg-blue-50/40"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-[90%] rounded-xl bg-[#0B1742] px-3.5 py-2.5 leading-relaxed whitespace-pre-wrap text-white">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="max-w-[90%] rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-800">
                        <AssistantMarkdown content={msg.content} />
                      </div>
                    )}
                    {msg.role === 'assistant' &&
                      msg.toolsUsed &&
                      msg.toolsUsed.length > 0 && (
                        <div className="mt-1 px-1 font-mono text-[10px] text-slate-500">
                          Checked: {msg.toolsUsed.join(' · ')}
                        </div>
                      )}
                  </div>
                ))
              )}

              {loading && (
                <div className="flex items-start">
                  <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-500">
                    Inspecting live VECTRA records...
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

            {/* Composer */}
            <form
              onSubmit={handleSubmit}
              className="border-t border-slate-200 bg-white p-3.5"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={loading}
                  placeholder={
                    isManager
                      ? 'Ask about fleet risk, approvals, or branch matching...'
                      : 'Ask about store vehicles, parts, or submitting a plan...'
                  }
                  className="h-10 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:bg-white focus:outline-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  aria-label="Send message"
                  className="inline-flex h-10 items-center justify-center rounded-lg bg-[#EA580C] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#DC4E07] disabled:opacity-50 shrink-0"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
