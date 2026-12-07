import crypto from 'crypto';
import type { Request, Response } from 'express';

const SESSION_COOKIE_NAME = 'reposense_gh_sid';
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

// Ephemeral fallback secret per process when SESSION_SECRET env var is unset
const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_AES_KEY = crypto
  .createHash('sha256')
  .update(SESSION_SIGNING_KEY)
  .digest();

function encryptSessionToken(token: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SESSION_AES_KEY, iv);
  const payload = JSON.stringify({
    t: token,
    exp: Date.now() + SESSION_TTL_MS,
  });
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptSessionToken(rawValue: string): string | undefined {
  const parts = rawValue.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return undefined;

  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');

    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      return undefined;
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', SESSION_AES_KEY, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');

    const parsed = JSON.parse(decrypted) as { t?: unknown; exp?: unknown };
    if (
      typeof parsed.t !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return undefined;
    }

    return parsed.t;
  } catch {
    return undefined;
  }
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

export function getSessionTokenFromRequest(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (!raw) return undefined;
  return decryptSessionToken(raw);
}

export function setSessionToken(
  req: Request,
  res: Response,
  token: string,
): void {
  const encrypted = encryptSessionToken(token);
  res.setHeader(
    'Set-Cookie',
    buildCookieHeader(encrypted, Math.floor(SESSION_TTL_MS / 1000), isHttpsRequest(req)),
  );
}

export function clearSessionToken(req: Request, res: Response): void {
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
