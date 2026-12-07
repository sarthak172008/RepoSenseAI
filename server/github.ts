import type {
  DeterministicMetrics,
  LanguageShare,
  RepoMetadata,
  SampledFile,
  TreeEntry,
} from '../src/types/repo.ts';

export class GitHubServiceError extends Error {
  status: number;
  rateLimited: boolean;
  canProvideToken: boolean;

  constructor(
    message: string,
    status = 400,
    options?: { rateLimited?: boolean; canProvideToken?: boolean },
  ) {
    super(message);
    this.name = 'GitHubServiceError';
    this.status = status;
    this.rateLimited = Boolean(options?.rateLimited);
    this.canProvideToken = Boolean(options?.canProvideToken);
  }
}

const VALID_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const VALID_BRANCH_RE = /^[A-Za-z0-9_./-]{1,200}$/;

export function parseGitHubRepoUrl(rawUrl: string): { owner: string; repo: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new GitHubServiceError('Please enter a GitHub repository URL.', 400);
  }

  let normalized = trimmed;
  if (/^github\.com\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new GitHubServiceError(
      'Invalid URL format. Please enter a public GitHub URL like https://github.com/expressjs/express.',
      400,
    );
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new GitHubServiceError('Only http or https GitHub URLs are supported.', 400);
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    throw new GitHubServiceError(
      'Only github.com repository URLs are supported.',
      400,
    );
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new GitHubServiceError(
      'Please include both the repository owner and name (for example: https://github.com/owner/repo).',
      400,
    );
  }

  const owner = parts[0];
  let repo = parts[1].replace(/\.git$/i, '');

  if (
    !VALID_SEGMENT_RE.test(owner) ||
    !VALID_SEGMENT_RE.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    throw new GitHubServiceError('Invalid GitHub owner or repository name.', 400);
  }

  return { owner, repo };
}

export function validateRepoParams(
  owner: string,
  repo: string,
  branch?: string,
  filePath?: string,
): void {
  if (
    !VALID_SEGMENT_RE.test(owner) ||
    !VALID_SEGMENT_RE.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    throw new GitHubServiceError('Invalid repository identifier.', 400);
  }

  if (branch !== undefined) {
    if (!VALID_BRANCH_RE.test(branch) || branch.includes('..')) {
      throw new GitHubServiceError('Invalid branch name.', 400);
    }
  }

  if (filePath !== undefined) {
    const clean = filePath.trim();
    if (
      !clean ||
      clean.startsWith('/') ||
      clean.includes('\\') ||
      clean.split('/').some((seg) => seg === '..' || seg === '.')
    ) {
      throw new GitHubServiceError('Invalid file path.', 400);
    }
  }
}

function getGitHubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoSense-AI-App',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const cleanToken = token?.trim();
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  return headers;
}

function formatRateLimitReset(resetHeader: string | null): string {
  if (!resetHeader) return 'Please try again shortly.';
  const resetMs = Number(resetHeader) * 1000;
  if (Number.isNaN(resetMs)) return 'Please try again shortly.';
  const mins = Math.max(1, Math.ceil((resetMs - Date.now()) / 60000));
  return `Rate limit resets in approximately ${mins} minute${mins === 1 ? '' : 's'}.`;
}

async function parseGitHubResponseJson<T>(response: Response): Promise<T> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text();
  const trimmed = rawText.trimStart();

  if (
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html')
  ) {
    throw new GitHubServiceError(
      `GitHub API returned an unexpected HTML response (HTTP ${response.status}).`,
      502,
    );
  }

  if (!trimmed) {
    return {} as T;
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new GitHubServiceError(
      `GitHub API returned malformed JSON (HTTP ${response.status}).`,
      502,
    );
  }
}

export async function validateGitHubTokenWithApi(
  token: string,
): Promise<{ remaining: number; limit: number }> {
  const response = await fetch('https://api.github.com/rate_limit', {
    headers: getGitHubHeaders(token),
    signal: AbortSignal.timeout(10000),
  });

  if (response.status === 401) {
    throw new GitHubServiceError(
      'GitHub rejected this Personal Access Token (401 Unauthorized). Please check the token and try again.',
      401,
      { canProvideToken: true },
    );
  }

  if (!response.ok) {
    throw new GitHubServiceError(
      `Unable to verify token with GitHub (HTTP ${response.status}).`,
      response.status >= 500 ? 502 : response.status,
      { canProvideToken: true },
    );
  }

  const data = await parseGitHubResponseJson<{
    resources?: { core?: { remaining?: number; limit?: number } };
  }>(response);
  return {
    remaining: data.resources?.core?.remaining ?? 0,
    limit: data.resources?.core?.limit ?? 5000,
  };
}

interface FetchAuthState {
  sessionToken?: string;
  useFallbackToken: boolean;
}

async function githubFetchJson<T>(
  url: string,
  authState?: FetchAuthState,
): Promise<T> {
  const fallbackToken =
    authState?.sessionToken?.trim() || process.env.GITHUB_TOKEN?.trim() || '';

  // For public repositories, always attempt unauthenticated request first unless
  // an earlier request in the same analysis already hit HTTP 403/429.
  const initialToken = authState?.useFallbackToken ? fallbackToken : undefined;
  let response = await fetch(url, {
    headers: getGitHubHeaders(initialToken),
    signal: AbortSignal.timeout(15000),
  });

  // If unauthenticated request returned HTTP 403 or 429 and we have a server-side token,
  // automatically retry authenticated without surfacing an error to the user.
  if (
    !initialToken &&
    (response.status === 403 || response.status === 429) &&
    fallbackToken
  ) {
    if (authState) {
      authState.useFallbackToken = true;
    }
    response = await fetch(url, {
      headers: getGitHubHeaders(fallbackToken),
      signal: AbortSignal.timeout(15000),
    });
  }

  if (!response.ok) {
    const remaining = response.headers.get('x-ratelimit-remaining');
    const resetHeader = response.headers.get('x-ratelimit-reset');

    if (response.status === 401) {
      throw new GitHubServiceError(
        'The saved GitHub Personal Access Token was rejected (401 Unauthorized). Clear it or provide a valid token.',
        401,
        { rateLimited: false, canProvideToken: true },
      );
    }

    if (response.status === 404) {
      throw new GitHubServiceError(
        'Repository or resource not found. Make sure the repository exists and is public.',
        404,
      );
    }

    if (response.status === 403 || response.status === 429) {
      const isRateLimit =
        response.status === 429 ||
        remaining === '0' ||
        response.headers.has('x-ratelimit-remaining');

      if (isRateLimit) {
        const resetNote = formatRateLimitReset(resetHeader);
        throw new GitHubServiceError(
          `GitHub unauthenticated API rate limit reached (HTTP ${response.status}). ${resetNote} You can optionally provide a GitHub Personal Access Token to continue immediately.`,
          response.status === 429 ? 429 : 403,
          { rateLimited: true, canProvideToken: true },
        );
      }

      throw new GitHubServiceError(
        `GitHub API returned HTTP 403 Forbidden. You can optionally provide a GitHub Personal Access Token to retry this request.`,
        403,
        { rateLimited: true, canProvideToken: true },
      );
    }

    if (response.status === 409) {
      throw new GitHubServiceError(
        'This repository appears to be empty (no commits or files found).',
        409,
      );
    }

    throw new GitHubServiceError(
      `GitHub API request failed with status ${response.status}.`,
      response.status >= 500 ? 502 : response.status,
    );
  }

  return parseGitHubResponseJson<T>(response);
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.github',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.output',
  'out',
  'coverage',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.venv',
  'venv',
  'env',
  'vendor',
  'target',
  '.idea',
  '.vscode',
  '.gradle',
  'Pods',
]);

const BINARY_OR_NOISE_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.bmp', '.tiff',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.mp4', '.mov', '.avi', '.webm', '.mp3', '.wav', '.ogg',
  '.zip', '.tar', '.gz', '.rar', '.7z', '.jar', '.war',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx',
  '.min.js', '.min.css', '.map',
  '.pyc', '.pyo', '.class', '.o', '.a',
]);

const LOCK_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'poetry.lock',
  'Cargo.lock',
  'Gemfile.lock',
  'composer.lock',
  'go.sum',
]);

function getExtension(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.min.js')) return '.min.js';
  if (lower.endsWith('.min.css')) return '.min.css';
  const idx = lower.lastIndexOf('.');
  return idx >= 0 ? lower.slice(idx) : '';
}

function isIgnoredPath(filePath: string): boolean {
  const segments = filePath.split('/');
  for (let i = 0; i < segments.length - 1; i++) {
    if (IGNORED_DIRS.has(segments[i])) {
      return true;
    }
  }
  const fileName = segments[segments.length - 1];
  if (LOCK_FILES.has(fileName)) return true;
  const ext = getExtension(fileName);
  if (BINARY_OR_NOISE_EXT.has(ext)) return true;
  return false;
}

const PRIORITY_MANIFESTS = new Set([
  'readme.md',
  'readme',
  'readme.rst',
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'go.mod',
  'cargo.toml',
  'gemfile',
  'composer.json',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'tsconfig.json',
  'vite.config.ts',
  'vite.config.js',
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'astro.config.mjs',
  'tailwind.config.js',
  'tailwind.config.ts',
  '.env.example',
]);

const ENTRY_POINT_NAMES = new Set([
  'main.ts', 'main.tsx', 'main.js', 'main.jsx',
  'index.ts', 'index.tsx', 'index.js', 'index.jsx',
  'app.ts', 'app.tsx', 'app.js', 'app.jsx',
  'server.ts', 'server.js', 'app.py', 'main.py',
  'manage.py', 'wsgi.py', 'asgi.py',
  'main.go', 'main.rs', 'lib.rs', 'program.cs',
  'application.java', 'main.java', 'layout.tsx', 'page.tsx',
]);

function scoreFileForSampling(entry: TreeEntry): number {
  const pathLower = entry.path.toLowerCase();
  const segments = pathLower.split('/');
  const fileName = segments[segments.length - 1];
  const depth = segments.length;

  let score = 0;

  if (PRIORITY_MANIFESTS.has(fileName) && depth <= 2) {
    score += fileName.startsWith('readme') ? 1000 : 900;
  }

  if (ENTRY_POINT_NAMES.has(fileName)) {
    score += 750 - depth * 25;
  }

  if (
    pathLower.includes('/routes/') ||
    pathLower.includes('/api/') ||
    pathLower.includes('/controllers/') ||
    pathLower.includes('/services/') ||
    pathLower.includes('/core/') ||
    pathLower.includes('/server/')
  ) {
    score += 420;
  }

  if (
    pathLower.includes('/models/') ||
    pathLower.includes('/schema') ||
    pathLower.includes('/store/') ||
    pathLower.includes('/hooks/') ||
    pathLower.includes('/components/')
  ) {
    score += 320;
  }

  if (pathLower.startsWith('src/') || pathLower.startsWith('app/') || pathLower.startsWith('lib/')) {
    score += 220;
  }

  // Penalize test/spec/fixture files for main architectural sampling unless needed
  if (
    pathLower.includes('.test.') ||
    pathLower.includes('.spec.') ||
    pathLower.includes('__tests__') ||
    pathLower.startsWith('test/') ||
    pathLower.startsWith('tests/') ||
    pathLower.includes('/fixtures/') ||
    pathLower.includes('/examples/')
  ) {
    score -= 300;
  }

  // Prefer concise readable source files over huge 100KB generated blobs
  const size = entry.size ?? 0;
  if (size > 60000) score -= 400;
  else if (size > 25000) score -= 120;
  else if (size > 200 && size < 15000) score += 80;

  score -= depth * 15;
  return score;
}

export async function fetchSingleFileContent(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  maxChars = 14000,
  authStateOrToken?: FetchAuthState | string,
): Promise<{ content: string; size: number; truncated: boolean }> {
  validateRepoParams(owner, repo, branch, filePath);

  const authState: FetchAuthState =
    typeof authStateOrToken === 'string' || authStateOrToken === undefined
      ? { sessionToken: authStateOrToken, useFallbackToken: false }
      : authStateOrToken;

  const encodedPath = filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');

  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;

  interface GitHubContentRes {
    type: string;
    size: number;
    encoding?: string;
    content?: string;
    download_url?: string | null;
  }

  const data = await githubFetchJson<GitHubContentRes>(url, authState);

  if (data.type !== 'file') {
    throw new GitHubServiceError('Selected path is not a file.', 400);
  }

  let rawText = '';
  if (data.encoding === 'base64' && data.content) {
    rawText = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');
  } else if (data.download_url) {
    // Only allow raw.githubusercontent.com for download_url
    const dlUrl = new URL(data.download_url);
    if (dlUrl.hostname !== 'raw.githubusercontent.com') {
      throw new GitHubServiceError('Unexpected file download host.', 502);
    }
    const rawRes = await fetch(dlUrl.toString(), {
      headers: { 'User-Agent': 'RepoSense-AI-App' },
      signal: AbortSignal.timeout(12000),
    });
    if (!rawRes.ok) {
      throw new GitHubServiceError('Could not download file content from GitHub.', 502);
    }
    rawText = await rawRes.text();
  }

  // Guard against binary files disguised with text extensions
  if (rawText.includes('\u0000')) {
    return {
      content: '[Binary file content omitted]',
      size: data.size ?? rawText.length,
      truncated: false,
    };
  }

  const truncated = rawText.length > maxChars;
  const content = truncated
    ? `${rawText.slice(0, maxChars)}\n\n... [Truncated after ${maxChars.toLocaleString()} characters]`
    : rawText;

  return {
    content,
    size: data.size ?? rawText.length,
    truncated,
  };
}

export async function fetchGitHubRepoMetadata(
  repoUrl: string,
  sessionToken?: string,
  authStateOverride?: FetchAuthState,
): Promise<RepoMetadata> {
  const { owner, repo } = parseGitHubRepoUrl(repoUrl);
  const authState: FetchAuthState = authStateOverride ?? {
    sessionToken,
    useFallbackToken: false,
  };

  interface GitHubRepoApi {
    name: string;
    full_name: string;
    description: string | null;
    html_url: string;
    private: boolean;
    default_branch: string;
    stargazers_count: number;
    forks_count: number;
    open_issues_count: number;
    watchers_count: number;
    size: number;
    language: string | null;
    topics?: string[];
    updated_at: string;
    license: { spdx_id?: string; name?: string } | null;
    owner: { login: string; avatar_url: string };
  }

  const repoData = await githubFetchJson<GitHubRepoApi>(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    authState,
  );

  if (repoData.private) {
    throw new GitHubServiceError(
      'Private repositories cannot be analyzed. Please provide a public GitHub repository URL.',
      403,
    );
  }

  const languagesRaw = await githubFetchJson<Record<string, number>>(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/languages`,
    authState,
  ).catch(() => ({}));

  const totalLangBytes = Object.values(languagesRaw).reduce((acc, v) => acc + v, 0);
  const languages: LanguageShare[] = Object.entries(languagesRaw)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, bytes]) => ({
      name,
      bytes,
      percentage: totalLangBytes > 0 ? Math.round((bytes / totalLangBytes) * 1000) / 10 : 0,
    }));

  return {
    owner: repoData.owner.login,
    name: repoData.name,
    fullName: repoData.full_name,
    description: repoData.description,
    htmlUrl: repoData.html_url,
    avatarUrl: repoData.owner.avatar_url,
    defaultBranch: repoData.default_branch,
    stars: repoData.stargazers_count,
    forks: repoData.forks_count,
    openIssues: repoData.open_issues_count,
    watchers: repoData.watchers_count,
    sizeKb: repoData.size,
    primaryLanguage: repoData.language,
    license: repoData.license?.spdx_id && repoData.license.spdx_id !== 'NOASSERTION'
      ? repoData.license.spdx_id
      : repoData.license?.name ?? null,
    topics: repoData.topics ?? [],
    updatedAt: repoData.updated_at,
    languages,
  };
}

export async function fetchGitHubFolderTree(
  owner: string,
  repo: string,
  branch: string,
  sessionToken?: string,
  authStateOverride?: FetchAuthState,
): Promise<{
  tree: TreeEntry[];
  rawTree: Array<{ path: string; type: 'blob' | 'tree'; size?: number }>;
  treeTruncated: boolean;
}> {
  validateRepoParams(owner, repo, branch);
  const authState: FetchAuthState = authStateOverride ?? {
    sessionToken,
    useFallbackToken: false,
  };

  const treeRes = await githubFetchJson<{
    truncated?: boolean;
    tree: Array<{ path: string; type: 'blob' | 'tree'; size?: number }>;
  }>(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    authState,
  );

  const rawTree = treeRes.tree ?? [];
  const tree: TreeEntry[] = rawTree
    .filter((e) => {
      const segs = e.path.split('/');
      return !segs.some((s, idx) => idx < segs.length - 1 && IGNORED_DIRS.has(s));
    })
    .slice(0, 1200)
    .map((e) => ({
      path: e.path,
      type: e.type,
      size: e.size,
    }));

  return {
    tree,
    rawTree,
    treeTruncated: Boolean(treeRes.truncated),
  };
}

export async function fetchRepositoryContext(
  repoUrl: string,
  sessionToken?: string,
): Promise<{
  metadata: RepoMetadata;
  tree: TreeEntry[];
  metrics: DeterministicMetrics;
  sampledFiles: SampledFile[];
}> {
  const authState: FetchAuthState = {
    sessionToken,
    useFallbackToken: false,
  };

  const metadata = await fetchGitHubRepoMetadata(repoUrl, sessionToken, authState);
  const { tree: uiTree, rawTree, treeTruncated } = await fetchGitHubFolderTree(
    metadata.owner,
    metadata.name,
    metadata.defaultBranch,
    sessionToken,
    authState,
  );
  const treeRes = { truncated: treeTruncated, tree: rawTree };

  const fullBlobs = rawTree.filter((e) => e.type === 'blob');
  const fullDirs = rawTree.filter((e) => e.type === 'tree');

  const candidateFiles = fullBlobs
    .filter((entry) => !isIgnoredPath(entry.path) && (entry.size ?? 0) <= 180000)
    .sort((a, b) => scoreFileForSampling(b) - scoreFileForSampling(a));

  const filesToFetch = candidateFiles.slice(0, 18);

  const sampledFiles: SampledFile[] = [];
  let totalCharsBudget = 44000;
  const BATCH_SIZE = 5;

  let rateLimitFailure: GitHubServiceError | null = null;

  for (let i = 0; i < filesToFetch.length && totalCharsBudget > 1000; i += BATCH_SIZE) {
    const batch = filesToFetch.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map(async (entry) => {
        const isReadmeOrManifest = PRIORITY_MANIFESTS.has(
          entry.path.split('/').pop()?.toLowerCase() ?? '',
        );
        const perFileCap = isReadmeOrManifest ? 6500 : 3800;
        const fetched = await fetchSingleFileContent(
          metadata.owner,
          metadata.name,
          metadata.defaultBranch,
          entry.path,
          perFileCap,
          authState,
        );
        return {
          path: entry.path,
          size: fetched.size,
          truncated: fetched.truncated,
          content: fetched.content,
        } satisfies SampledFile;
      }),
    );

    for (const result of results) {
      if (result.status === 'fulfilled') {
        const file = result.value;
        if (file.content.length <= totalCharsBudget) {
          sampledFiles.push(file);
          totalCharsBudget -= file.content.length;
        } else if (totalCharsBudget > 1200) {
          sampledFiles.push({
            ...file,
            truncated: true,
            content: `${file.content.slice(0, totalCharsBudget)}\n\n... [Truncated to fit analysis context budget]`,
          });
          totalCharsBudget = 0;
        }
      } else if (
        result.reason instanceof GitHubServiceError &&
        result.reason.canProvideToken &&
        !rateLimitFailure
      ) {
        rateLimitFailure = result.reason;
      }
    }

    if (rateLimitFailure && sampledFiles.length === 0) {
      throw rateLimitFailure;
    }
  }

  const configFilesDetected = fullBlobs
    .map((f) => f.path)
    .filter((p) => PRIORITY_MANIFESTS.has(p.split('/').pop()?.toLowerCase() ?? '') && p.split('/').length <= 2)
    .slice(0, 20);

  const entryPointsDetected = fullBlobs
    .map((f) => f.path)
    .filter((p) => !isIgnoredPath(p) && ENTRY_POINT_NAMES.has(p.split('/').pop()?.toLowerCase() ?? ''))
    .slice(0, 15);

  const testFileCount = fullBlobs.filter((f) => {
    const lower = f.path.toLowerCase();
    return (
      lower.includes('.test.') ||
      lower.includes('.spec.') ||
      lower.includes('__tests__') ||
      lower.startsWith('test/') ||
      lower.startsWith('tests/')
    );
  }).length;

  const largestSampledFiles = [...sampledFiles]
    .sort((a, b) => b.size - a.size)
    .slice(0, 5)
    .map((f) => ({ path: f.path, size: f.size }));

  const metrics: DeterministicMetrics = {
    totalFiles: fullBlobs.length,
    totalDirectories: fullDirs.length,
    treeTruncated: Boolean(treeRes.truncated),
    sampledFileCount: sampledFiles.length,
    testFileCount,
    configFilesDetected,
    entryPointsDetected,
    largestSampledFiles,
  };

  return {
    metadata,
    tree: uiTree,
    metrics,
    sampledFiles,
  };
}
