export class ApiClientError extends Error {
  status: number;
  rateLimited: boolean;
  canProvideToken: boolean;

  constructor(
    message: string,
    status = 500,
    options?: { rateLimited?: boolean; canProvideToken?: boolean },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.rateLimited = Boolean(options?.rateLimited);
    this.canProvideToken = Boolean(options?.canProvideToken);
  }
}

export async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text();
  const trimmed = rawText.trimStart();

  const looksLikeHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  if (looksLikeHtml) {
    throw new ApiClientError(
      `Received an HTML page instead of a JSON API response (HTTP ${response.status}). Make sure the backend API server is running and routing /api/* requests correctly.`,
      response.status || 502,
    );
  }

  let parsed: Record<string, unknown> = {};
  if (trimmed.length > 0) {
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new ApiClientError(
        `Server returned a non-JSON response (HTTP ${response.status}).`,
        response.status || 502,
      );
    }
  }

  if (!response.ok) {
    const errorMessage =
      typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error
        : `Request failed with HTTP ${response.status}.`;
    throw new ApiClientError(errorMessage, response.status, {
      rateLimited: Boolean(parsed.rateLimited),
      canProvideToken: Boolean(parsed.canProvideToken),
    });
  }

  return parsed as T;
}
