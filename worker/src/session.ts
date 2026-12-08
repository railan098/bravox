import { base64url, HttpError, timingSafeEqual } from './http';

/**
 * Sessão do operador guardada em cookie cifrado (AES-GCM) e HttpOnly.
 * O navegador nunca vê os tokens do Supabase; o JS do admin só recebe o
 * token anti-CSRF, que precisa voltar no cabeçalho X-CSRF-Token.
 */
export interface SessionData {
  v: 1;
  /** access token (JWT) do Supabase do operador */
  at: string;
  /** refresh token do Supabase */
  rt: string;
  /** expiração do access token (epoch s) */
  exp: number;
  uid: string;
  email: string;
  csrf: string;
  /** início da sessão (epoch s) — limita a vida total */
  iat: number;
}

export const COOKIE_NAME = '__Host-bravox_session';
export const SESSION_MAX_AGE = 7 * 24 * 3600;
export const CSRF_HEADER = 'X-CSRF-Token';

const keyCache = new Map<string, Promise<CryptoKey>>();

function sessionKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (!key) {
    key = (async () => {
      const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
      return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('bravox-session'), info: new TextEncoder().encode('v1') },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );
    })();
    keyCache.set(secret, key);
  }
  return key;
}

export async function sealSession(data: SessionData, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(data));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sessionKey(secret), plain));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv);
  out.set(cipher, iv.length);
  return base64url.encode(out);
}

export async function openSession(value: string, secret: string, nowS = Math.floor(Date.now() / 1000)): Promise<SessionData | null> {
  try {
    const raw = base64url.decode(value);
    if (raw.length < 29) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await sessionKey(secret), raw.slice(12));
    const data = JSON.parse(new TextDecoder().decode(plain)) as SessionData;
    if (data.v !== 1 || !data.at || !data.rt || !data.csrf) return null;
    if (nowS - data.iat > SESSION_MAX_AGE) return null;
    return data;
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name = COOKIE_NAME): string | null {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function sessionCookie(value: string, maxAge = SESSION_MAX_AGE): string {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export function clearSessionCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export function newCsrfToken(): string {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * Proteção CSRF para escritas: a origem precisa ser o próprio site e o
 * cabeçalho X-CSRF-Token precisa conferir com o valor guardado na sessão.
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('Origin');
  const self = new URL(request.url).origin;
  if (origin) {
    if (origin !== self) throw new HttpError(403, 'Requisição bloqueada: origem diferente do painel.');
    return;
  }
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin') throw new HttpError(403, 'Requisição bloqueada: origem diferente do painel.');
}

export function assertCsrf(request: Request, session: SessionData): void {
  assertSameOrigin(request);
  const token = request.headers.get(CSRF_HEADER) || '';
  if (!token || !timingSafeEqual(token, session.csrf)) {
    throw new HttpError(403, 'Sessão desatualizada. Recarregue a página e tente novamente.');
  }
}

/** Decodifica o payload de um JWT sem validar (o token veio do próprio Supabase, dentro do cookie cifrado). */
export function jwtExpiry(token: string): number {
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64url.decode(token.split('.')[1])));
    return typeof payload.exp === 'number' ? payload.exp : 0;
  } catch {
    return 0;
  }
}
