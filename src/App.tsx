import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Code2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitFork,
  KeyRound,
  Layers,
  Loader2,
  MessageSquare,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { AnalyzeResponse, ExplanationMode } from './types/repo';
import { FolderTree } from './components/FolderTree';
import { ArchitectureDiagram } from './components/ArchitectureDiagram';
import { FileInspectorDrawer } from './components/FileInspectorDrawer';
import { ChatAssistant } from './components/ChatAssistant';
import { GitHubTokenPrompt } from './components/GitHubTokenPrompt';
import { ApiClientError, parseJsonResponse } from './utils/apiClient';
import { downloadMarkdownFile } from './utils/exportMarkdown';

const EXAMPLE_REPOS = [
  {
    label: 'expressjs/express',
    url: 'https://github.com/expressjs/express',
    note: 'Minimalist Node.js web framework',
  },
  {
    label: 'sindresorhus/ky',
    url: 'https://github.com/sindresorhus/ky',
    note: 'Tiny Fetch HTTP client in TypeScript',
  },
  {
    label: 'vitejs/vite',
    url: 'https://github.com/vitejs/vite',
    note: 'Next-generation frontend build tool',
  },
  {
    label: 'fastapi/fastapi',
    url: 'https://github.com/fastapi/fastapi',
    note: 'High-performance Python API framework',
  },
];

const LANG_COLORS: Record<string, string> = {
  TypeScript: '#38BDF8',
  JavaScript: '#FACC15',
  Python: '#34D399',
  Go: '#22D3EE',
  Rust: '#FB923C',
  Java: '#F87171',
  HTML: '#F472B6',
  CSS: '#A78BFA',
  Shell: '#94A3B8',
};

function formatCompactNumber(num: number): string {
  return new Intl.NumberFormat('en-US').format(num);
}

function formatSizeKb(kb: number): string {
  if (kb < 1024) return `${kb} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function CopyCommandButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100 transition-colors shrink-0"
      title="Copy command"
    >
      {copied ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-emerald-400">Copied</span>
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

export default function App() {
  const [repoUrl, setRepoUrl] = useState('');
  const [mode, setMode] = useState<ExplanationMode>('beginner');
  const [loading, setLoading] = useState(false);
  const [loadingStage, setLoadingStage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [canProvideToken, setCanProvideToken] = useState(false);
  const [hasSessionToken, setHasSessionToken] = useState(false);
  const [data, setData] = useState<AnalyzeResponse | null>(null);
  const [inspectedFile, setInspectedFile] = useState<string | null>(null);
  const [mobilePanel, setMobilePanel] = useState<'analysis' | 'files' | 'chat'>('analysis');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetch('/api/github-token/status', { credentials: 'same-origin' })
      .then((res) =>
        parseJsonResponse<{ hasSessionToken?: boolean }>(res),
      )
      .then((status) => {
        if (typeof status.hasSessionToken === 'boolean') {
          setHasSessionToken(status.hasSessionToken);
        }
      })
      .catch(() => {
        // Ignore status check error on boot
      });
  }, []);

  const sampledPaths = useMemo(
    () => data?.contextFiles.map((f) => f.path) ?? [],
    [data],
  );

  const handleClearSessionToken = async () => {
    try {
      await fetch('/api/github-token', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'RepoSense' },
      });
      setHasSessionToken(false);
    } catch {
      // Ignore clear failure
    }
  };

  const analyzeRepository = async (targetUrl: string, targetMode: ExplanationMode = mode) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setError('Please paste a public GitHub repository URL to analyze.');
      setCanProvideToken(false);
      return;
    }

    setRepoUrl(trimmed);
    setError(null);
    setCanProvideToken(false);
    setLoading(true);
    setInspectedFile(null);
    setAvatarFailed(false);
    setLoadingStage('Validating repository URL and fetching metadata from GitHub...');

    const stageTimer = window.setTimeout(() => {
      setLoadingStage('Sampling key manifests and source files, then synthesizing architecture with Gemini...');
    }, 1800);

    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ repoUrl: trimmed, mode: targetMode }),
      });

      const payload = await parseJsonResponse<AnalyzeResponse>(response);
      setData(payload);
      setMobilePanel('analysis');
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.canProvideToken) {
        setCanProvideToken(true);
      }
      if (err instanceof TypeError) {
        // Network-level failure (e.g. proxy timeout, dropped connection, or unreachable server)
        let healthOk = false;
        try {
          const healthRes = await fetch('/api/health', {
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
          });
          healthOk = healthRes.ok;
        } catch {
          healthOk = false;
        }

        setError(
          healthOk
            ? 'The connection to /api/analyze was interrupted before the response completed (this can happen on very large repositories or temporary network drops). Please click Analyze Repository to retry.'
            : 'Unable to reach the backend API server (/api/health failed). Ensure the API server or Vercel serverless function is running and refresh the page.',
        );
      } else {
        setError(
          err instanceof Error ? err.message : 'Unable to analyze repository.',
        );
      }
    } finally {
      window.clearTimeout(stageTimer);
      setLoading(false);
      setLoadingStage('');
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    analyzeRepository(repoUrl, mode);
  };

  const handleReset = () => {
    setData(null);
    setError(null);
    setCanProvideToken(false);
    setInspectedFile(null);
    setRepoUrl('');
    window.setTimeout(() => urlInputRef.current?.focus(), 50);
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Top Bar: 3-zone contract */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-slate-800/90">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-2.5 text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                x="2"
                y="2"
                width="20"
                height="20"
                rx="5"
                stroke="#38BDF8"
                strokeWidth="1.8"
              />
              <path
                d="M8 9L11 12L8 15"
                stroke="#38BDF8"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M13 15H16.5"
                stroke="#E2E8F0"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
            <span>RepoSense AI</span>
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            {data ? (
              <>
                <a
                  href="#overview"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Overview
                </a>
                <a
                  href="#architecture"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Architecture
                </a>
                <a
                  href="#flow"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Execution Flow
                </a>
                <a
                  href="#setup"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Setup & Guide
                </a>
                <a
                  href="#insights"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Insights
                </a>
              </>
            ) : (
              <>
                <a
                  href="#analyzer"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Analyzer
                </a>
                <a
                  href="#examples"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Examples
                </a>
                <a
                  href="#capabilities"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Capabilities
                </a>
              </>
            )}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {data ? (
              <button
                type="button"
                onClick={() => downloadMarkdownFile(data)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export Markdown
              </button>
            ) : (
              <button
                type="button"
                onClick={() => urlInputRef.current?.focus()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                Analyze Repo
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Command Input Bar (always accessible at top of workspace) */}
        <section id="analyzer" className="bg-[#111827] border border-slate-800 rounded-lg p-4 sm:p-5">
          {!data && (
            <div className="mb-5 max-w-3xl">
              <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-slate-50 text-balance">
                Understand any public GitHub codebase in seconds.
              </h1>
              <p className="mt-2 text-[15px] leading-relaxed text-slate-300">
                Paste a repository URL to inspect its folder structure, technology stack,
                architecture diagram, step-by-step execution flow, and chat directly with an
                AI assistant grounded in the actual source files.
              </p>
            </div>
          )}

          <form onSubmit={handleFormSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1 min-w-0">
              <Code2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={urlInputRef}
                type="text"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repository"
                disabled={loading}
                aria-label="GitHub repository URL"
                className="w-full h-11 bg-[#0B0F17] border border-slate-700/80 rounded-md pl-10 pr-4 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500 transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="h-11 px-6 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Analyzing...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Analyze Repository
                </>
              )}
            </button>

            {data && (
              <button
                type="button"
                onClick={handleReset}
                disabled={loading}
                className="h-11 px-4 rounded-md border border-slate-700 hover:border-slate-500 text-slate-300 hover:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </form>

          {hasSessionToken && (
            <div className="mt-2.5 flex items-center justify-between gap-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  Optional GitHub fallback token active in server session (used only if unauthenticated requests hit rate limits).
                </span>
              </span>
              <button
                type="button"
                onClick={handleClearSessionToken}
                className="text-slate-300 hover:text-slate-100 underline decoration-slate-600 shrink-0"
              >
                Clear token
              </button>
            </div>
          )}

          {error && (
            <div className="mt-4">
              <div
                role="alert"
                className="p-3.5 rounded-md border border-red-500/40 bg-red-950/30 flex items-start gap-3 text-sm text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold text-red-100">Could not analyze repository</div>
                  <p className="text-xs leading-relaxed text-red-200/90">{error}</p>
                </div>
              </div>

              {canProvideToken && (
                <GitHubTokenPrompt
                  hasExistingSessionToken={hasSessionToken}
                  onClearToken={handleClearSessionToken}
                  onTokenSaved={() => {
                    setHasSessionToken(true);
                    setCanProvideToken(false);
                    setError(null);
                    if (repoUrl.trim()) {
                      void analyzeRepository(repoUrl, mode);
                    }
                  }}
                  onDismiss={() => setCanProvideToken(false)}
                />
              )}
            </div>
          )}
        </section>

        {/* Loading Skeleton State */}
        {loading && (
          <section className="space-y-4" aria-busy="true">
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 flex items-center gap-3.5">
              <Loader2 className="w-5 h-5 text-sky-400 animate-spin shrink-0" />
              <div>
                <div className="text-sm font-semibold text-slate-100">
                  Analyzing Repository
                </div>
                <div className="text-xs text-slate-400 mt-0.5">{loadingStage}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[270px_1fr_360px] gap-4">
              <div className="h-[420px] bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-3">
                <div className="h-4 w-32 bg-slate-800 rounded" />
                <div className="h-8 w-full bg-slate-800/70 rounded" />
                <div className="space-y-2 pt-2">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div key={n} className="h-5 bg-slate-800/50 rounded w-4/5" />
                  ))}
                </div>
              </div>
              <div className="h-[420px] bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
                <div className="h-6 w-56 bg-slate-800 rounded" />
                <div className="h-4 w-full bg-slate-800/60 rounded" />
                <div className="h-4 w-11/12 bg-slate-800/60 rounded" />
                <div className="h-44 w-full bg-slate-800/40 rounded mt-4" />
              </div>
              <div className="h-[420px] bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-3">
                <div className="h-5 w-40 bg-slate-800 rounded" />
                <div className="h-24 w-full bg-slate-800/40 rounded" />
                <div className="h-12 w-full bg-slate-800/40 rounded" />
              </div>
            </div>
          </section>
        )}

        {/* Landing Empty State (Examples + Capabilities) */}
        {!loading && !data && (
          <div className="space-y-6">
            <section id="examples" className="bg-[#111827] border border-slate-800 rounded-lg p-5">
              <div className="flex items-center justify-between gap-4 mb-4">
                <h2 className="text-sm font-semibold text-slate-100">
                  Try an Example Public Repository
                </h2>
                <span className="text-xs text-slate-400">
                  One-click live analysis via GitHub REST API
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {EXAMPLE_REPOS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => analyzeRepository(item.url, mode)}
                    className="text-left p-3.5 rounded-md border border-slate-800 bg-[#0B0F17] hover:border-sky-500/60 transition-colors group"
                  >
                    <div className="font-mono text-xs font-semibold text-sky-400 group-hover:text-sky-300 truncate">
                      {item.label}
                    </div>
                    <div className="mt-1 text-xs text-slate-400 leading-relaxed">
                      {item.note}
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <section id="capabilities" className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-2">
                <Compass className="w-5 h-5 text-sky-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  Structured Codebase Mapping
                </h3>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Automatically prioritizes READMEs, manifests, entry points, and core modules
                  to map architecture, execution flow, and file responsibilities.
                </p>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  Facts vs. Inferences Separated
                </h3>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Distinguishes confirmed repository facts observed in sampled files from
                  architectural inferences so developers know exactly what is verified.
                </p>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-2">
                <MessageSquare className="w-5 h-5 text-sky-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  Grounded AI Assistant & Inspector
                </h3>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Click any file in the repository tree to read source code, request a file-level
                  breakdown, or ask questions in Beginner or Advanced mode.
                </p>
              </div>
            </section>
          </div>
        )}

        {/* Populated Analysis Dashboard */}
        {!loading && data && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            className="space-y-5"
          >
            {/* Repository Summary Card */}
            <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  {!avatarFailed && data.metadata.avatarUrl ? (
                    <img
                      src={data.metadata.avatarUrl}
                      alt={`${data.metadata.owner} avatar`}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                      className="w-11 h-11 rounded-md border border-slate-700/80 object-cover shrink-0 bg-slate-900"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-md border border-slate-700/80 bg-slate-900 flex items-center justify-center font-mono text-sm font-bold text-sky-400 shrink-0">
                      {data.metadata.owner.slice(0, 2).toUpperCase()}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <a
                        href={data.metadata.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-lg font-bold text-slate-50 hover:text-sky-400 transition-colors inline-flex items-center gap-1.5 font-mono truncate"
                      >
                        {data.metadata.fullName}
                        <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </a>
                    </div>
                    <p className="mt-1 text-sm text-slate-300 leading-relaxed max-w-3xl">
                      {data.metadata.description || 'No repository description provided on GitHub.'}
                    </p>
                  </div>
                </div>

                {/* Unboxed Tabular Stats */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300 font-mono tabular-nums shrink-0">
                  <span className="inline-flex items-center gap-1.5">
                    <Star className="w-3.5 h-3.5 text-amber-400" />
                    {formatCompactNumber(data.metadata.stars)} stars
                  </span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <GitFork className="w-3.5 h-3.5 text-slate-400" />
                    {formatCompactNumber(data.metadata.forks)} forks
                  </span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-slate-400" />
                    {data.metadata.defaultBranch}
                  </span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span>{data.metadata.license ?? 'No License'}</span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span>{formatSizeKb(data.metadata.sizeKb)}</span>
                </div>
              </div>

              {/* Language Bar + Coverage Notice */}
              <div className="pt-3 border-t border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-2 flex-1 min-w-0">
                  {data.metadata.languages.length > 0 && (
                    <>
                      <div className="h-1.5 w-full max-w-xl rounded-sm overflow-hidden bg-slate-800 flex">
                        {data.metadata.languages.map((lang) => (
                          <div
                            key={lang.name}
                            style={{
                              width: `${Math.max(lang.percentage, 1)}%`,
                              backgroundColor: LANG_COLORS[lang.name] ?? '#64748B',
                            }}
                            title={`${lang.name}: ${lang.percentage}%`}
                          />
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono tabular-nums">
                        {data.metadata.languages.slice(0, 5).map((lang, idx) => (
                          <span key={lang.name} className="inline-flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-xs inline-block"
                              style={{ backgroundColor: LANG_COLORS[lang.name] ?? '#64748B' }}
                            />
                            <span className="text-slate-200">{lang.name}</span>
                            <span>{lang.percentage}%</span>
                            {idx < Math.min(data.metadata.languages.length, 5) - 1 && (
                              <span className="text-slate-700 ml-1" aria-hidden="true">·</span>
                            )}
                          </span>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                <div className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
                  Sampled {data.metrics.sampledFileCount} of {formatCompactNumber(data.metrics.totalFiles)} files
                  {data.metrics.treeTruncated && (
                    <span className="text-amber-400 ml-2">
                      (Large repo tree truncated to top entries)
                    </span>
                  )}
                </div>
              </div>
            </section>

            {/* Workspace Toolbar: Explanation Mode + Mobile Panel Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium text-slate-400">Explanation Mode</span>
                <div
                  className="inline-flex items-center p-1 bg-[#111827] border border-slate-800 rounded-md"
                  role="group"
                  aria-label="Explanation depth mode"
                >
                  <button
                    type="button"
                    onClick={() => setMode('beginner')}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      mode === 'beginner'
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Beginner
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('advanced')}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      mode === 'advanced'
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Advanced
                  </button>
                </div>
              </div>

              {/* Mobile/Tablet View Tabs (hidden on xl desktop where all 3 columns show) */}
              <div className="flex xl:hidden items-center p-1 bg-[#111827] border border-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => setMobilePanel('analysis')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    mobilePanel === 'analysis'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Analysis
                </button>
                <button
                  type="button"
                  onClick={() => setMobilePanel('files')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    mobilePanel === 'files'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Files ({data.tree.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMobilePanel('chat')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    mobilePanel === 'chat'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  AI Assistant
                </button>
              </div>
            </div>

            {/* 3-Column Workspace Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] xl:grid-cols-[270px_minmax(0,1fr)_370px] gap-5 items-start">
              {/* Column 1: Interactive Folder Tree */}
              <aside
                className={`${
                  mobilePanel === 'files' ? 'block' : 'hidden lg:block'
                } bg-[#111827] border border-slate-800 rounded-lg lg:sticky lg:top-20`}
              >
                <FolderTree
                  entries={data.tree}
                  sampledPaths={sampledPaths}
                  selectedFilePath={inspectedFile}
                  onSelectFile={(path) => setInspectedFile(path)}
                />
              </aside>

              {/* Column 2: Structured Analysis Canvas */}
              <div
                className={`${
                  mobilePanel === 'analysis' ? 'block' : 'hidden lg:block'
                } space-y-5 min-w-0`}
              >
                {/* 01. Project Overview */}
                <section
                  id="overview"
                  className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4"
                >
                  <h2 className="text-base font-semibold text-slate-100">
                    01. Project Overview
                  </h2>
                  <p className="text-[15px] leading-relaxed text-slate-200">
                    {data.analysis.projectOverview.summary}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80 text-sm">
                    <div className="space-y-1">
                      <div className="text-xs font-medium text-slate-400">Problem Solved</div>
                      <p className="text-slate-300 leading-relaxed text-[13.5px]">
                        {data.analysis.projectOverview.problemSolved}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs font-medium text-slate-400">Target Users</div>
                      <p className="text-slate-300 leading-relaxed text-[13.5px]">
                        {data.analysis.projectOverview.targetUsers}
                      </p>
                    </div>
                  </div>

                  {/* Facts vs Inferences */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-800/80">
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Confirmed Facts (Observed in Files)
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed list-disc pl-4">
                        {data.analysis.projectOverview.confirmedFacts.map((fact, idx) => (
                          <li key={idx}>{fact}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                        <Sparkles className="w-3.5 h-3.5" />
                        AI-Generated Inferences
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed list-disc pl-4">
                        {data.analysis.projectOverview.inferredInsights.map((insight, idx) => (
                          <li key={idx}>{insight}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>

                {/* 02. Technology Stack */}
                <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-semibold text-slate-100">
                      02. Technology Stack
                    </h2>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {data.analysis.techStack.length} technologies identified
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-2 pr-4 font-medium">Technology</th>
                          <th className="py-2 pr-4 font-medium">Category</th>
                          <th className="py-2 pr-4 font-medium">Role in Project</th>
                          <th className="py-2 font-medium text-right">Evidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {data.analysis.techStack.map((tech, idx) => (
                          <tr key={idx} className="hover:bg-slate-800/30 transition-colors">
                            <td className="py-2.5 pr-4 font-semibold text-slate-100 whitespace-nowrap">
                              {tech.name}
                            </td>
                            <td className="py-2.5 pr-4 text-slate-400 whitespace-nowrap">
                              {tech.category}
                            </td>
                            <td className="py-2.5 pr-4 text-slate-300 leading-relaxed">
                              {tech.role}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setInspectedFile(tech.evidenceFile)}
                                className="font-mono text-sky-400 hover:text-sky-300 underline decoration-sky-500/30"
                              >
                                {tech.evidenceFile}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* 03. Architecture & Interactive Diagram */}
                <section
                  id="architecture"
                  className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4"
                >
                  <h2 className="text-base font-semibold text-slate-100">
                    03. Architecture & Component Map
                  </h2>
                  <ArchitectureDiagram
                    pattern={data.analysis.architecture.pattern}
                    overview={data.analysis.architecture.overview}
                    dataFlowSummary={data.analysis.architecture.dataFlowSummary}
                    nodes={data.analysis.architecture.nodes}
                    edges={data.analysis.architecture.edges}
                    onSelectFile={(path) => setInspectedFile(path)}
                  />
                </section>

                {/* 04. Folder Structure Purpose */}
                <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
                  <h2 className="text-base font-semibold text-slate-100">
                    04. Key Folder & File Organization
                  </h2>
                  <div className="divide-y divide-slate-800/70">
                    {data.analysis.folderStructure.map((item, idx) => (
                      <div
                        key={idx}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4 text-xs"
                      >
                        <div className="sm:w-56 shrink-0 flex items-center gap-2">
                          <span className="font-mono font-medium text-sky-300">
                            {item.path}
                          </span>
                          <span className="text-slate-500 font-mono">{item.kind}</span>
                        </div>
                        <p className="text-slate-300 leading-relaxed">{item.purpose}</p>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 05. Core Functionality & Execution Flow */}
                <section
                  id="flow"
                  className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-6"
                >
                  <div className="space-y-4">
                    <h2 className="text-base font-semibold text-slate-100">
                      05. Core Functionality
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {data.analysis.coreFunctionality.map((feat, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-md border border-slate-800 bg-[#0B0F17] space-y-2"
                        >
                          <div className="text-sm font-semibold text-slate-100">
                            {feat.feature}
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {feat.description}
                          </p>
                          {feat.keyFiles.length > 0 && (
                            <div className="pt-1 flex flex-wrap gap-2">
                              {feat.keyFiles.map((file) => (
                                <button
                                  key={file}
                                  type="button"
                                  onClick={() => setInspectedFile(file)}
                                  className="font-mono text-[11px] text-sky-400 hover:text-sky-300 underline decoration-sky-500/30"
                                >
                                  {file}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-5 border-t border-slate-800/80 space-y-4">
                    <h3 className="text-sm font-semibold text-slate-100">
                      Step-by-Step Execution Flow
                    </h3>
                    <div className="space-y-3">
                      {data.analysis.executionFlow
                        .slice()
                        .sort((a, b) => a.stepNumber - b.stepNumber)
                        .map((step) => (
                          <div
                            key={step.stepNumber}
                            className="flex items-start gap-3.5 p-3 rounded-md border border-slate-800/80 bg-[#0B0F17]"
                          >
                            <span className="w-6 h-6 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 font-mono text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums">
                              {step.stepNumber}
                            </span>
                            <div className="space-y-1 min-w-0">
                              <div className="text-sm font-medium text-slate-100">
                                {step.title}
                              </div>
                              <p className="text-xs text-slate-300 leading-relaxed">
                                {step.description}
                              </p>
                              {step.involvedFiles.length > 0 && (
                                <div className="pt-1 flex flex-wrap gap-2">
                                  {step.involvedFiles.map((file) => (
                                    <button
                                      key={file}
                                      type="button"
                                      onClick={() => setInspectedFile(file)}
                                      className="font-mono text-[11px] text-sky-400 hover:text-sky-300"
                                    >
                                      {file}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                </section>

                {/* 06. Important Code Files */}
                <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
                  <h2 className="text-base font-semibold text-slate-100">
                    06. Important Code Files
                  </h2>
                  <div className="divide-y divide-slate-800/80">
                    {data.analysis.importantFiles.map((file, idx) => (
                      <div
                        key={idx}
                        className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => setInspectedFile(file.path)}
                              className="font-mono font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1.5"
                            >
                              <FileCode2 className="w-3.5 h-3.5" />
                              {file.path}
                            </button>
                            <span className="text-slate-600">·</span>
                            <span
                              className={`font-mono ${
                                file.complexity.toLowerCase() === 'high'
                                  ? 'text-amber-400'
                                  : file.complexity.toLowerCase() === 'moderate'
                                    ? 'text-sky-300'
                                    : 'text-emerald-400'
                              }`}
                            >
                              {file.complexity} complexity
                            </span>
                          </div>
                          <p className="text-xs text-slate-200">{file.role}</p>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            {file.keyExportsOrLogic}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setInspectedFile(file.path)}
                          className="px-3 py-1.5 rounded border border-slate-700 hover:border-sky-500/60 text-xs text-slate-200 hover:text-sky-200 transition-colors shrink-0 self-start whitespace-nowrap"
                        >
                          Inspect & Explain
                        </button>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 07. Local Setup Guide */}
                <section
                  id="setup"
                  className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                      <Terminal className="w-4 h-4 text-sky-400" />
                      07. Local Setup Guide
                    </h2>
                    <span className="text-xs font-mono text-slate-400">
                      Source: {data.analysis.setupGuide.confirmedFrom}
                    </span>
                  </div>

                  {data.analysis.setupGuide.prerequisites.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-slate-400">
                        Prerequisites
                      </div>
                      <ul className="list-disc pl-5 text-xs text-slate-300 space-y-1">
                        {data.analysis.setupGuide.prerequisites.map((p, idx) => (
                          <li key={idx}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-slate-400">
                        Install Dependencies
                      </div>
                      <div className="rounded-md border border-slate-800 bg-[#0B0F17] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-slate-500">bash</span>
                          <CopyCommandButton
                            text={data.analysis.setupGuide.installCommands.join('\n')}
                          />
                        </div>
                        <pre className="text-xs font-mono text-slate-200 overflow-x-auto leading-5">
                          {data.analysis.setupGuide.installCommands.join('\n') || '# Check README.md'}
                        </pre>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-slate-400">
                        Run Locally
                      </div>
                      <div className="rounded-md border border-slate-800 bg-[#0B0F17] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-slate-500">bash</span>
                          <CopyCommandButton
                            text={data.analysis.setupGuide.runCommands.join('\n')}
                          />
                        </div>
                        <pre className="text-xs font-mono text-slate-200 overflow-x-auto leading-5">
                          {data.analysis.setupGuide.runCommands.join('\n') || '# Check package scripts'}
                        </pre>
                      </div>
                    </div>
                  </div>

                  {data.analysis.setupGuide.envNotes && (
                    <p className="text-xs text-slate-400 leading-relaxed">
                      <span className="font-semibold text-slate-200">Environment Notes: </span>
                      {data.analysis.setupGuide.envNotes}
                    </p>
                  )}
                </section>

                {/* 08. Mode-Focused Guide (Beginner Guide vs Advanced Complexity & Improvements) */}
                <section
                  id="insights"
                  className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-5"
                >
                  {mode === 'beginner' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                          <BookOpen className="w-4 h-4 text-sky-400" />
                          08. Beginner's Guide
                        </h2>
                        <button
                          type="button"
                          onClick={() => setMode('advanced')}
                          className="text-xs text-sky-400 hover:text-sky-300"
                        >
                          Switch to Advanced Insights
                        </button>
                      </div>

                      <div className="p-3.5 rounded-md border border-slate-800 bg-[#0B0F17] space-y-1.5">
                        <div className="text-xs font-medium text-sky-300">
                          Mental Model & Analogy
                        </div>
                        <p className="text-sm text-slate-200 leading-relaxed">
                          {data.analysis.beginnerGuide.analogy}
                        </p>
                      </div>

                      <p className="text-sm text-slate-300 leading-relaxed">
                        {data.analysis.beginnerGuide.plainEnglishSummary}
                      </p>

                      {data.analysis.beginnerGuide.whereToStartReading.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-slate-200">
                            Recommended Reading Order
                          </div>
                          <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-300 leading-relaxed">
                            {data.analysis.beginnerGuide.whereToStartReading.map((step, idx) => (
                              <li key={idx}>{step}</li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {data.analysis.beginnerGuide.keyTerms.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-slate-800/80">
                          <div className="text-xs font-semibold text-slate-200">
                            Key Terms Explained
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {data.analysis.beginnerGuide.keyTerms.map((item, idx) => (
                              <div
                                key={idx}
                                className="p-3 rounded border border-slate-800 bg-[#0B0F17] space-y-1"
                              >
                                <div className="text-xs font-semibold text-slate-100">
                                  {item.term}
                                </div>
                                <div className="text-xs text-slate-400 leading-relaxed">
                                  {item.meaning}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                          <Wrench className="w-4 h-4 text-sky-400" />
                          08. Advanced Insights, Complexity & Improvements
                        </h2>
                        <button
                          type="button"
                          onClick={() => setMode('beginner')}
                          className="text-xs text-sky-400 hover:text-sky-300"
                        >
                          Switch to Beginner Guide
                        </button>
                      </div>

                      {/* Deterministic Repo Metrics */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="p-3 rounded border border-slate-800 bg-[#0B0F17]">
                          <div className="text-[11px] text-slate-400">Total Files</div>
                          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-100">
                            {formatCompactNumber(data.metrics.totalFiles)}
                          </div>
                        </div>
                        <div className="p-3 rounded border border-slate-800 bg-[#0B0F17]">
                          <div className="text-[11px] text-slate-400">Directories</div>
                          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-100">
                            {formatCompactNumber(data.metrics.totalDirectories)}
                          </div>
                        </div>
                        <div className="p-3 rounded border border-slate-800 bg-[#0B0F17]">
                          <div className="text-[11px] text-slate-400">Test Files Detected</div>
                          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-100">
                            {formatCompactNumber(data.metrics.testFileCount)}
                          </div>
                        </div>
                        <div className="p-3 rounded border border-slate-800 bg-[#0B0F17]">
                          <div className="text-[11px] text-slate-400">Entry Points</div>
                          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-100">
                            {data.metrics.entryPointsDetected.length}
                          </div>
                        </div>
                      </div>

                      {/* Complexity Hotspots */}
                      {data.analysis.advancedInsights.complexityHotspots.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-slate-200">
                            Complexity Hotspots
                          </div>
                          <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-md bg-[#0B0F17]">
                            {data.analysis.advancedInsights.complexityHotspots.map((spot, idx) => (
                              <div key={idx} className="p-3 space-y-1 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-100">{spot.area}</span>
                                  <button
                                    type="button"
                                    onClick={() => setInspectedFile(spot.file)}
                                    className="font-mono text-sky-400 hover:text-sky-300"
                                  >
                                    {spot.file}
                                  </button>
                                </div>
                                <p className="text-slate-300 leading-relaxed">{spot.observation}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Trade-offs & Potential Issues */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-slate-200">
                            Architectural Trade-offs
                          </div>
                          <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-300 leading-relaxed">
                            {data.analysis.advancedInsights.architecturalTradeoffs.map((t, idx) => (
                              <li key={idx}>{t}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-amber-400">
                            Potential Issues & Risks
                          </div>
                          <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-300 leading-relaxed">
                            {data.analysis.advancedInsights.potentialIssues.map((issue, idx) => (
                              <li key={idx}>{issue}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {/* Suggested Improvements */}
                      {data.analysis.advancedInsights.suggestedImprovements.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-slate-800/80">
                          <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                            <Layers className="w-3.5 h-3.5 text-sky-400" />
                            Suggested Improvements
                          </div>
                          <div className="space-y-2">
                            {data.analysis.advancedInsights.suggestedImprovements.map((imp, idx) => (
                              <div
                                key={idx}
                                className="p-3 rounded border border-slate-800 bg-[#0B0F17] space-y-1 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-100">{imp.title}</span>
                                  <span className="font-mono text-slate-400">
                                    Priority: {imp.priority}
                                  </span>
                                </div>
                                <p className="text-slate-300 leading-relaxed">{imp.rationale}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>
              </div>

              {/* Column 3: Interactive AI Assistant */}
              <aside
                className={`${
                  mobilePanel === 'chat' ? 'block' : 'hidden xl:block'
                } xl:sticky xl:top-20`}
              >
                <ChatAssistant
                  metadata={data.metadata}
                  tree={data.tree}
                  metrics={data.metrics}
                  contextFiles={data.contextFiles}
                  suggestedQuestions={data.analysis.suggestedQuestions}
                  mode={mode}
                />
              </aside>
            </div>
          </motion.div>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-800/80 py-4 px-6 text-xs text-slate-500">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>RepoSense AI — Public GitHub Repository Explainer</span>
          <span>Powered by GitHub REST API and Google Gemini</span>
        </div>
      </footer>

      {/* File Source & Explanation Slide-over Drawer */}
      {data && (
        <FileInspectorDrawer
          isOpen={Boolean(inspectedFile)}
          owner={data.metadata.owner}
          repo={data.metadata.name}
          branch={data.metadata.defaultBranch}
          htmlUrl={data.metadata.htmlUrl}
          filePath={inspectedFile}
          mode={mode}
          cachedSampledFiles={data.contextFiles}
          hasSessionToken={hasSessionToken}
          onSessionTokenChanged={setHasSessionToken}
          onClose={() => setInspectedFile(null)}
        />
      )}
    </div>
  );
}
