import { useEffect, useRef, useState } from 'react';
import { Loader2, MessageSquare, Send, Trash2 } from 'lucide-react';
import type {
  ChatMessage,
  DeterministicMetrics,
  ExplanationMode,
  RepoMetadata,
  SampledFile,
  TreeEntry,
} from '../types/repo';
import { SafeMarkdown } from './SafeMarkdown';
import { parseJsonResponse } from '../utils/apiClient';

interface ChatAssistantProps {
  metadata: RepoMetadata;
  tree: TreeEntry[];
  metrics: DeterministicMetrics;
  contextFiles: SampledFile[];
  suggestedQuestions: string[];
  mode: ExplanationMode;
}

export function ChatAssistant({
  metadata,
  tree,
  metrics,
  contextFiles,
  suggestedQuestions,
  mode,
}: ChatAssistantProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMessages([]);
    setError(null);
  }, [metadata.fullName]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isSending) return;

    const nextHistory: ChatMessage[] = [
      ...messages,
      { role: 'user', content: trimmed },
    ];
    setMessages(nextHistory);
    setInput('');
    setError(null);
    setIsSending(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          metadata,
          tree,
          metrics,
          contextFiles,
          history: messages,
          question: trimmed,
          mode,
        }),
      });
      const data = await parseJsonResponse<{ answer: string }>(res);
      setMessages([
        ...nextHistory,
        { role: 'assistant', content: data.answer },
      ]);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach AI assistant.',
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendQuestion(input);
  };

  const quickPrompts =
    suggestedQuestions.length > 0
      ? suggestedQuestions
      : [
          'Where does the application start?',
          'How are the core modules connected?',
          'Where should I modify code to add a new feature?',
          'Explain the main entry point in simple terms.',
        ];

  return (
    <div className="flex flex-col h-full bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-sky-400 shrink-0" />
          <h3 className="text-sm font-semibold text-slate-100 truncate">
            Repository Assistant
          </h3>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => setMessages([])}
            className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 transition-colors"
            title="Clear conversation"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto p-4 space-y-4 min-h-[320px] max-h-[540px] lg:max-h-[calc(100vh-300px)]"
      >
        {messages.length === 0 ? (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-slate-400">
              Ask questions about <span className="font-mono text-slate-200">{metadata.fullName}</span>.
              Answers are grounded in the {contextFiles.length} sampled files and full repository tree.
            </p>
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">
                Suggested Questions
              </div>
              <div className="space-y-1.5">
                {quickPrompts.map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => sendQuestion(q)}
                    className="w-full text-left px-3 py-2 rounded-md border border-slate-800 bg-[#0B0F17] hover:border-sky-500/60 hover:text-sky-200 text-xs text-slate-300 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div
              key={idx}
              className={
                msg.role === 'user'
                  ? 'ml-6 p-3 rounded-lg bg-sky-500/15 border border-sky-500/30 text-[13.5px] text-slate-100'
                  : 'p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800/90'
              }
            >
              <div className="text-[11px] font-mono text-slate-400 mb-1.5">
                {msg.role === 'user' ? 'You' : 'RepoSense AI'}
              </div>
              {msg.role === 'user' ? (
                <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
              ) : (
                <SafeMarkdown content={msg.content} />
              )}
            </div>
          ))
        )}

        {isSending && (
          <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 flex items-center gap-2.5 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
            <span>Searching sampled codebase and composing grounded answer...</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-md border border-red-500/40 bg-red-950/30 text-xs text-red-200">
            {error}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-slate-800 bg-[#0D131F]"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask where logic lives or how files interact..."
            disabled={isSending}
            className="flex-1 min-w-0 bg-[#0B0F17] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500/70"
          />
          <button
            type="submit"
            disabled={isSending || !input.trim()}
            aria-label="Send question"
            className="p-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 transition-colors shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
