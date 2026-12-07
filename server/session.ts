import crypto from 'crypto';
import type { Request, Response } from 'express';

const SESSION_COOKIE_NAME = 'reposense_gh_sid';
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_SESSIONS = 1000;

// Ephemeral fallback secret per process when SESSION_SECRET env var is unset
const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface SessionEntry {
  token: string;
  expiresAt: number;
}

const tokenSessions = new Map<string, SessionEntry>();

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [sid, entry] of tokenSessions.entries()) {
    if (entry.expiresAt <= now) {
      tokenSessions.delete(sid);
    }
  }
}

function signSessionId(sid: string): string {
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(sid)
    .digest('hex');
  return `${sid}.${sig}`;
}

function verifySignedSessionId(rawValue: string): string | null {
  const dotIdx = rawValue.indexOf('.');
  if (dotIdx <= 0) return null;
  const sid = rawValue.slice(0, dotIdx);
  const sig = rawValue.slice(dotIdx + 1);
  if (!/^[a-f0-9]{48}$/.test(sid) || !/^[a-f0-9]{64}$/.test(sig)) {
    return null;
  }

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(sid)
    .digest('hex');

  const sigBuf = Buffer.from(sig, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  return sid;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.get('x-forwarded-proto');
  return typeof proto === 'string' && proto.split(',')[0].trim() === 'https';
}

function buildCookieHeader(
  value: string,
  maxAgeSeconds: number,
  https: boolean,
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function getSessionIdFromRequest(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (!raw) return null;
  return verifySignedSessionId(raw);
}

export function getSessionTokenFromRequest(req: Request): string | undefined {
  pruneExpiredSessions();
  const sid = getSessionIdFromRequest(req);
  if (!sid) return undefined;
  const entry = tokenSessions.get(sid);
  if (!entry || entry.expiresAt <= Date.now()) {
    tokenSessions.delete(sid);
    return undefined;
  }
  return entry.token;
}

export function setSessionToken(
  req: Request,
  res: Response,
  token: string,
): void {
  pruneExpiredSessions();
  if (tokenSessions.size >= MAX_SESSIONS) {
    const oldestKey = tokenSessions.keys().next().value;
    if (oldestKey) tokenSessions.delete(oldestKey);
  }

  const existingSid = getSessionIdFromRequest(req);
  const sid = existingSid ?? crypto.randomBytes(24).toString('hex');

  tokenSessions.set(sid, {
    token,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });

  const signed = signSessionId(sid);
  res.setHeader(
    'Set-Cookie',
    buildCookieHeader(signed, Math.floor(SESSION_TTL_MS / 1000), isHttpsRequest(req)),
  );
}

export function clearSessionToken(req: Request, res: Response): void {
  const sid = getSessionIdFromRequest(req);
  if (sid) {
    tokenSessions.delete(sid);
  }
  res.setHeader('Set-Cookie', buildCookieHeader('', 0, isHttpsRequest(req)));
}

export function assertSameOriginRequest(req: Request): boolean {
  const customHeader = req.get('x-requested-with');
  if (customHeader !== 'RepoSense') {
    return false;
  }

  const origin = req.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = (
        req.get('x-forwarded-host') ||
        req.get('host') ||
        ''
      )
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (!expectedHost || originHost !== expectedHost) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}
