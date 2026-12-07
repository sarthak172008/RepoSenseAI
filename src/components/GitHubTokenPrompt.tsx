import { useState } from 'react';
import { KeyRound, Loader2, Shield } from 'lucide-react';
import { parseJsonResponse } from '../utils/apiClient';

interface GitHubTokenPromptProps {
  onTokenSaved: () => void;
  onDismiss?: () => void;
  hasExistingSessionToken?: boolean;
  onClearToken?: () => Promise<void>;
}

export function GitHubTokenPrompt({
  onTokenSaved,
  onDismiss,
  hasExistingSessionToken = false,
  onClearToken,
}: GitHubTokenPromptProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = tokenInput.trim();
    if (!candidate) {
      setLocalError('Enter a GitHub Personal Access Token or dismiss this prompt.');
      return;
    }

    setSubmitting(true);
    setLocalError(null);

    try {
      const res = await fetch('/api/github-token', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'RepoSense',
        },
        body: JSON.stringify({ token: candidate }),
      });

      await parseJsonResponse<{ ok: boolean }>(res);

      // Immediately clear token from client memory once stored in HttpOnly session
      setTokenInput('');
      onTokenSaved();
    } catch (err: unknown) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to save GitHub token.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-3 p-4 rounded-md border border-amber-500/35 bg-[#121927] space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <KeyRound className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-100">
              Optional: Continue with a GitHub Personal Access Token
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Public repositories do not require a token unless GitHub rate-limits
              unauthenticated requests. Provide a read-only token below to retry
              automatically. It is stored only in an encrypted, HttpOnly server
              session and never saved in browser storage.
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="password"
          value={tokenInput}
          onChange={(e) => setTokenInput(e.target.value)}
          placeholder="ghp_... or github_pat_..."
          autoComplete="off"
          spellCheck={false}
          disabled={submitting}
          aria-label="Optional GitHub Personal Access Token"
          className="flex-1 min-w-0 h-9 bg-[#0B0F17] border border-slate-700/80 rounded-md px-3 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
        />
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="submit"
            disabled={submitting || !tokenInput.trim()}
            className="h-9 px-3.5 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save Token & Retry
          </button>
          {hasExistingSessionToken && onClearToken && (
            <button
              type="button"
              onClick={onClearToken}
              disabled={submitting}
              className="h-9 px-3 rounded-md border border-slate-700 hover:border-slate-500 text-xs text-slate-300 transition-colors whitespace-nowrap"
            >
              Clear Saved Token
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              disabled={submitting}
              className="h-9 px-3 rounded-md text-xs text-slate-400 hover:text-slate-200 transition-colors whitespace-nowrap"
            >
              Dismiss
            </button>
          )}
        </div>
      </form>

      {localError && (
        <div className="text-xs text-red-300">{localError}</div>
      )}

      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span>
          Your token stays on the server for this session only and is never written
          to localStorage, sessionStorage, or logs.
        </span>
      </div>
    </div>
  );
}
