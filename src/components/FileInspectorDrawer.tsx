import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, FileCode2, Loader2, Sparkles, X } from 'lucide-react';
import type { ExplanationMode, FileInspectionResponse, SampledFile } from '../types/repo';
import { ApiClientError, parseJsonResponse } from '../utils/apiClient';
import { GitHubTokenPrompt } from './GitHubTokenPrompt';

interface FileInspectorDrawerProps {
  isOpen: boolean;
  owner: string;
  repo: string;
  branch: string;
  htmlUrl: string;
  filePath: string | null;
  mode: ExplanationMode;
  cachedSampledFiles: SampledFile[];
  hasSessionToken?: boolean;
  onSessionTokenChanged?: (hasToken: boolean) => void;
  onClose: () => void;
}

export function FileInspectorDrawer({
  isOpen,
  owner,
  repo,
  branch,
  htmlUrl,
  filePath,
  mode,
  cachedSampledFiles,
  hasSessionToken = false,
  onSessionTokenChanged,
  onClose,
}: FileInspectorDrawerProps) {
  const [fileData, setFileData] = useState<FileInspectionResponse | null>(null);
  const [loadingContent, setLoadingContent] = useState(false);
  const [loadingExplain, setLoadingExplain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canProvideToken, setCanProvideToken] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadFile = useCallback(async () => {
    if (!filePath) return;
    setError(null);
    setCanProvideToken(false);
    setFileData(null);
    setLoadingContent(true);
    try {
      const res = await fetch('/api/file', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner,
          repo,
          branch,
          filePath,
          explain: false,
          mode,
        }),
      });
      const data = await parseJsonResponse<FileInspectionResponse>(res);
      setFileData(data);
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.canProvideToken) {
        setCanProvideToken(true);
      }
      setError(err instanceof Error ? err.message : 'Failed to load file.');
    } finally {
      setLoadingContent(false);
    }
  }, [filePath, owner, repo, branch, mode]);

  useEffect(() => {
    if (!isOpen || !filePath) return;

    setError(null);
    setCanProvideToken(false);

    const sampled = cachedSampledFiles.find((f) => f.path === filePath);
    if (sampled) {
      setFileData({
        path: sampled.path,
        size: sampled.size,
        truncated: sampled.truncated,
        content: sampled.content,
      });
      setLoadingContent(false);
    } else {
      void loadFile();
    }
  }, [isOpen, filePath, cachedSampledFiles, loadFile]);

  const handleExplainFile = async () => {
    if (!filePath) return;
    setLoadingExplain(true);
    setError(null);
    setCanProvideToken(false);
    try {
      const res = await fetch('/api/file', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner,
          repo,
          branch,
          filePath,
          explain: true,
          mode,
        }),
      });
      const data = await parseJsonResponse<FileInspectionResponse>(res);
      setFileData(data);
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.canProvideToken) {
        setCanProvideToken(true);
      }
      setError(err instanceof Error ? err.message : 'Could not explain file.');
    } finally {
      setLoadingExplain(false);
    }
  };

  const handleCopyCode = async () => {
    if (!fileData?.content) return;
    try {
      await navigator.clipboard.writeText(fileData.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  if (!isOpen || !filePath) return null;

  const githubFileUrl = `${htmlUrl}/blob/${encodeURIComponent(branch)}/${filePath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/')}`;

  const lines = fileData?.content.split('\n') ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect ${filePath}`}
    >
      <div
        className="w-full max-w-3xl h-full bg-[#0F1520] border-l border-slate-800 flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="font-mono text-sm font-semibold text-slate-100 truncate">
                {filePath}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
              {fileData && <span>{fileData.size.toLocaleString()} bytes</span>}
              {fileData?.truncated && (
                <>
                  <span>·</span>
                  <span className="text-amber-400">Preview truncated</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExplainFile}
              disabled={loadingExplain || loadingContent}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
            >
              {loadingExplain ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {fileData?.explanation ? 'Refresh Explanation' : 'Explain This File'}
            </button>
            <a
              href={githubFileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-700 hover:border-slate-500 text-xs text-slate-300 transition-colors whitespace-nowrap"
            >
              GitHub
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close file inspector"
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="space-y-2">
              <div className="p-3.5 rounded-md border border-red-500/40 bg-red-950/30 text-xs text-red-200">
                {error}
              </div>
              {canProvideToken && (
                <GitHubTokenPrompt
                  hasExistingSessionToken={hasSessionToken}
                  onTokenSaved={() => {
                    onSessionTokenChanged?.(true);
                    setCanProvideToken(false);
                    void loadFile();
                  }}
                  onDismiss={() => setCanProvideToken(false)}
                />
              )}
            </div>
          )}

          {fileData?.explanation && (
            <div className="p-4 rounded-lg border border-sky-500/30 bg-[#111A2B] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-sky-300">
                  AI File Explanation ({mode === 'beginner' ? 'Beginner Mode' : 'Advanced Mode'})
                </h4>
                <span className="text-[11px] font-mono text-slate-400">
                  Grounded in file source
                </span>
              </div>
              <p className="text-sm text-slate-200 leading-relaxed">
                {fileData.explanation.summary}
              </p>
              <div className="text-xs text-slate-300 leading-relaxed">
                <span className="font-semibold text-slate-100">Responsibility: </span>
                {fileData.explanation.responsibility}
              </div>

              {fileData.explanation.keySymbols.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-xs font-semibold text-slate-200">
                    Key Symbols & Functions
                  </div>
                  <div className="divide-y divide-slate-800/80 border border-slate-800 rounded bg-[#0B0F17]">
                    {fileData.explanation.keySymbols.map((sym, idx) => (
                      <div key={idx} className="px-3 py-2 text-xs">
                        <span className="font-mono text-sky-300 font-medium">
                          {sym.name}
                        </span>
                        <span className="text-slate-500 mx-1.5">—</span>
                        <span className="text-slate-300">{sym.description}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {fileData.explanation.connections.length > 0 && (
                <div className="text-xs text-slate-300">
                  <span className="font-semibold text-slate-100">Imports / Connections: </span>
                  {fileData.explanation.connections.join(' · ')}
                </div>
              )}

              <div className="text-xs text-slate-400">
                <span className="font-semibold text-slate-200">Complexity Note: </span>
                {fileData.explanation.complexityNote}
              </div>
            </div>
          )}

          {loadingContent ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
              <span>Fetching file contents from GitHub...</span>
            </div>
          ) : fileData ? (
            <div className="border border-slate-800 rounded-lg bg-[#0B0F17] overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <span className="font-mono tabular-nums">
                  {lines.length.toLocaleString()} lines
                </span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-slate-100 transition-colors"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy source
                    </>
                  )}
                </button>
              </div>

              <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
                <table className="w-full border-collapse font-mono text-[12px] leading-5">
                  <tbody>
                    {lines.map((line, i) => (
                      <tr key={i} className="hover:bg-slate-800/35">
                        <td className="select-none text-right pr-3 pl-3 py-0.5 text-slate-600 w-12 align-top tabular-nums">
                          {i + 1}
                        </td>
                        <td className="pr-4 py-0.5 text-slate-200 whitespace-pre">
                          {line || ' '}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
