import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  fetchGitHubFolderTree,
  fetchGitHubRepoMetadata,
  fetchRepositoryContext,
  fetchSingleFileContent,
  GitHubServiceError,
  validateGitHubTokenWithApi,
} from './github.js';
import {
  assertSameOriginRequest,
  clearSessionToken,
  getSessionTokenFromRequest,
  setSessionToken,
} from './session.js';
import {
  analyzeRepositoryWithGemini,
  answerRepoQuestionWithGemini,
  explainFileWithGemini,
  GeminiServiceError,
} from './gemini.js';
import type {
  ChatMessage,
  DeterministicMetrics,
  ExplanationMode,
  RepoMetadata,
  SampledFile,
  TreeEntry,
} from '../src/types/repo.js';

function normalizeUrlHost(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withProtocol).host.toLowerCase();
  } catch {
    return null;
  }
}

function isAllowedCorsOrigin(origin: string, req: Request): boolean {
  try {
    const parsed = new URL(origin);
    const host = parsed.host.toLowerCase();
    const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (expectedHost && host === expectedHost) return true;

    const configuredHosts = [
      process.env.APP_URL,
      process.env.VERCEL_URL,
      process.env.VERCEL_BRANCH_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
    ]
      .map(normalizeUrlHost)
      .filter((value): value is string => Boolean(value));

    if (configuredHosts.includes(host)) {
      return true;
    }

    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function toSafeApiErrorStatus(status: number): number {
  // Reverse proxies such as AI Studio's nginx intercept 403, 502, 503, 504 with HTML pages.
  // Map them to safe JSON-preserving status codes on /api/* responses.
  if (status === 403) return 422;
  if (status === 502 || status === 503 || status === 504) return 500;
  return status;
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    if (origin && isAllowedCorsOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Requested-With');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/github-token/status', (req: Request, res: Response) => {
    const hasSessionToken = Boolean(getSessionTokenFromRequest(req));
    const hasServerEnvToken = Boolean(process.env.GITHUB_TOKEN?.trim());
    res.json({ hasSessionToken, hasServerEnvToken });
  });

  app.post('/api/github-token', async (req: Request, res: Response) => {
    if (!assertSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }

    try {
      const body = req.body as { token?: unknown };
      if (typeof body?.token !== 'string') {
        res.status(400).json({ error: 'Please provide a GitHub Personal Access Token.' });
        return;
      }

      const token = body.token.trim();
      if (token.length < 8 || token.length > 300 || /\s/.test(token)) {
        res.status(400).json({ error: 'Invalid GitHub token format.' });
        return;
      }

      const rateLimit = await validateGitHubTokenWithApi(token);
      setSessionToken(req, res, token);

      res.json({
        ok: true,
        hasSessionToken: true,
        rateLimit,
      });
    } catch (err) {
      if (err instanceof GitHubServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({
          error: err.message,
          rateLimited: err.rateLimited,
          canProvideToken: err.canProvideToken,
        });
        return;
      }
      res.status(500).json({ error: 'Unable to validate GitHub token.' });
    }
  });

  app.delete('/api/github-token', (req: Request, res: Response) => {
    if (!assertSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    clearSessionToken(req, res);
    res.json({ ok: true, hasSessionToken: false });
  });

  app.post('/api/github/repo', async (req: Request, res: Response) => {
    try {
      const body = req.body as { repoUrl?: unknown };
      if (typeof body?.repoUrl !== 'string') {
        res.status(400).json({ error: 'repoUrl must be a string.' });
        return;
      }

      const sessionToken = getSessionTokenFromRequest(req);
      const metadata = await fetchGitHubRepoMetadata(body.repoUrl, sessionToken);
      res.json({ metadata });
    } catch (err) {
      if (err instanceof GitHubServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({
          error: err.message,
          rateLimited: err.rateLimited,
          canProvideToken: err.canProvideToken,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/github/tree', async (req: Request, res: Response) => {
    try {
      const body = req.body as { owner?: unknown; repo?: unknown; branch?: unknown };
      if (
        typeof body?.owner !== 'string' ||
        typeof body?.repo !== 'string' ||
        typeof body?.branch !== 'string'
      ) {
        res.status(400).json({ error: 'owner, repo, and branch are required.' });
        return;
      }

      const sessionToken = getSessionTokenFromRequest(req);
      const treeData = await fetchGitHubFolderTree(
        body.owner,
        body.repo,
        body.branch,
        sessionToken,
      );
      res.json({
        tree: treeData.tree,
        treeTruncated: treeData.treeTruncated,
      });
    } catch (err) {
      if (err instanceof GitHubServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({
          error: err.message,
          rateLimited: err.rateLimited,
          canProvideToken: err.canProvideToken,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gemini/analyze', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        metadata?: RepoMetadata;
        tree?: TreeEntry[];
        metrics?: DeterministicMetrics;
        contextFiles?: SampledFile[];
        mode?: unknown;
      };

      if (!body?.metadata || !Array.isArray(body?.tree) || !Array.isArray(body?.contextFiles)) {
        res.status(400).json({ error: 'metadata, tree, and contextFiles are required.' });
        return;
      }

      const mode: ExplanationMode =
        body.mode === 'advanced' ? 'advanced' : 'beginner';

      const metrics: DeterministicMetrics = body.metrics ?? {
        totalFiles: body.tree.length,
        totalDirectories: 0,
        treeTruncated: false,
        sampledFileCount: body.contextFiles.length,
        testFileCount: 0,
        configFilesDetected: [],
        entryPointsDetected: [],
        largestSampledFiles: [],
      };

      const analysis = await analyzeRepositoryWithGemini(
        body.metadata,
        body.tree,
        metrics,
        body.contextFiles,
        mode,
      );

      res.json({ analysis });
    } catch (err) {
      if (err instanceof GeminiServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/analyze', async (req: Request, res: Response) => {
    try {
      const body = req.body as { repoUrl?: unknown; mode?: unknown };
      if (typeof body?.repoUrl !== 'string') {
        res.status(400).json({ error: 'repoUrl must be a string.' });
        return;
      }

      const mode: ExplanationMode =
        body.mode === 'advanced' ? 'advanced' : 'beginner';

      const sessionToken = getSessionTokenFromRequest(req);
      const repoData = await fetchRepositoryContext(body.repoUrl, sessionToken);
      const analysis = await analyzeRepositoryWithGemini(
        repoData.metadata,
        repoData.tree,
        repoData.metrics,
        repoData.sampledFiles,
        mode,
      );

      res.json({
        metadata: repoData.metadata,
        tree: repoData.tree,
        metrics: repoData.metrics,
        contextFiles: repoData.sampledFiles,
        analysis,
      });
    } catch (err) {
      if (err instanceof GitHubServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({
          error: err.message,
          rateLimited: err.rateLimited,
          canProvideToken: err.canProvideToken,
        });
        return;
      }
      if (err instanceof GeminiServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/file', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        owner?: unknown;
        repo?: unknown;
        branch?: unknown;
        filePath?: unknown;
        explain?: unknown;
        mode?: unknown;
      };

      if (
        typeof body?.owner !== 'string' ||
        typeof body?.repo !== 'string' ||
        typeof body?.branch !== 'string' ||
        typeof body?.filePath !== 'string'
      ) {
        res.status(400).json({ error: 'owner, repo, branch, and filePath are required.' });
        return;
      }

      const sessionToken = getSessionTokenFromRequest(req);
      const fetched = await fetchSingleFileContent(
        body.owner,
        body.repo,
        body.branch,
        body.filePath,
        16000,
        sessionToken,
      );

      let explanation;
      if (body.explain === true) {
        const mode: ExplanationMode =
          body.mode === 'advanced' ? 'advanced' : 'beginner';
        explanation = await explainFileWithGemini(
          `${body.owner}/${body.repo}`,
          body.filePath,
          fetched.content,
          mode,
        );
      }

      res.json({
        path: body.filePath,
        size: fetched.size,
        truncated: fetched.truncated,
        content: fetched.content,
        explanation,
      });
    } catch (err) {
      if (err instanceof GitHubServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({
          error: err.message,
          rateLimited: err.rateLimited,
          canProvideToken: err.canProvideToken,
        });
        return;
      }
      if (err instanceof GeminiServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        metadata?: RepoMetadata;
        tree?: TreeEntry[];
        metrics?: DeterministicMetrics;
        contextFiles?: SampledFile[];
        history?: ChatMessage[];
        question?: unknown;
        mode?: unknown;
      };

      if (typeof body?.question !== 'string' || !body.question.trim()) {
        res.status(400).json({ error: 'Please enter a question.' });
        return;
      }

      if (!body.metadata || !Array.isArray(body.contextFiles) || !Array.isArray(body.tree)) {
        res.status(400).json({ error: 'Repository context is missing. Please analyze a repository first.' });
        return;
      }

      const mode: ExplanationMode =
        body.mode === 'advanced' ? 'advanced' : 'beginner';

      const answer = await answerRepoQuestionWithGemini({
        metadata: body.metadata,
        tree: body.tree,
        metrics: body.metrics ?? {
          totalFiles: body.tree.length,
          totalDirectories: 0,
          treeTruncated: false,
          sampledFileCount: body.contextFiles.length,
          testFileCount: 0,
          configFilesDetected: [],
          entryPointsDetected: [],
          largestSampledFiles: [],
        },
        contextFiles: body.contextFiles.slice(0, 22),
        history: Array.isArray(body.history) ? body.history : [],
        question: body.question.trim().slice(0, 1500),
        mode,
      });

      res.json({ answer });
    } catch (err) {
      if (err instanceof GitHubServiceError || err instanceof GeminiServiceError) {
        res.status(toSafeApiErrorStatus(err.status)).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: message });
    }
  });

  // Ensure unmatched /api/* routes always return JSON instead of falling through to index.html
  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Ensure Express middleware errors (e.g. malformed JSON body or payload too large) return JSON
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? ((err as { status: number }).status)
        : typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? ((err as { statusCode: number }).statusCode)
          : 500;

    if (req.originalUrl.startsWith('/api')) {
      const message =
        err instanceof Error ? err.message : 'Unexpected API error.';
      res.status(status).json({ error: message });
      return;
    }

    next(err);
  });

  return app;
}
