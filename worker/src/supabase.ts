import type { Env } from './env';
import { HttpError } from './http';

export const ORIGINALS_BUCKET = 'bravox-originals';
export const DISPLAY_BUCKET = 'bravox-display';

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in: number;
  user: { id: string; email?: string };
}

/**
 * Cliente mínimo do Supabase. Ações administrativas sempre usam o JWT do
 * operador, para que o RLS do banco e do Storage decida o que é permitido.
 * Nenhuma chave privilegiada é usada pelo Worker.
 */
export class Supabase {
  readonly url: string;

  constructor(private readonly env: Env, private readonly token?: string) {
    this.url = env.SUPABASE_URL.replace(/\/+$/, '');
  }

  withToken(token: string): Supabase {
    return new Supabase(this.env, token);
  }

  private headers(extra: HeadersInit = {}): Headers {
    const h = new Headers(extra);
    h.set('apikey', this.env.SUPABASE_PUBLISHABLE_KEY);
    if (this.token) h.set('Authorization', `Bearer ${this.token}`);
    return h;
  }

  // ---------------------------------------------------------------- Auth

  async signIn(email: string, password: string): Promise<AuthTokens> {
    const res = await fetch(`${this.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ email, password }),
    });
    if (res.status === 400 || res.status === 401) {
      const body = (await res.json().catch(() => ({}))) as { error_code?: string; msg?: string };
      if (body.error_code === 'email_not_confirmed') {
        throw new HttpError(401, 'Este e-mail ainda não foi confirmado. Confirme pelo link recebido ou peça ao responsável.');
      }
      throw new HttpError(401, 'E-mail ou senha incorretos.');
    }
    if (res.status === 429) throw new HttpError(429, 'Muitas tentativas de entrada. Aguarde alguns minutos.');
    if (!res.ok) throw new HttpError(502, 'O serviço de login não respondeu. Tente novamente em instantes.');
    return (await res.json()) as AuthTokens;
  }

  async refresh(refreshToken: string): Promise<AuthTokens | null> {
    const res = await fetch(`${this.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new HttpError(502, 'Não foi possível renovar a sessão agora. Tente novamente.');
    return (await res.json()) as AuthTokens;
  }

  async signOut(): Promise<void> {
    await fetch(`${this.url}/auth/v1/logout?scope=local`, { method: 'POST', headers: this.headers() }).catch(() => undefined);
  }

  // ---------------------------------------------------------- PostgREST

  async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = this.headers(init.headers);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const res = await fetch(`${this.url}/rest/v1/${path}`, { ...init, headers });
    if (!res.ok) throw await restError(res);
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.rest<T>(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  }

  // ------------------------------------------------------------ Storage

  async upload(bucket: string, path: string, body: Uint8Array | ArrayBuffer, contentType: string, upsert = false): Promise<void> {
    const res = await fetch(`${this.url}/storage/v1/object/${bucket}/${encodePath(path)}`, {
      method: 'POST',
      headers: this.headers({
        'Content-Type': contentType,
        'Cache-Control': 'max-age=31536000, immutable',
        'x-upsert': upsert ? 'true' : 'false',
      }),
      body,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error('Falha no envio ao Storage', res.status, detail);
      if (res.status === 403 || res.status === 401) throw new HttpError(403, 'Sua conta não tem permissão para enviar arquivos.');
      if (res.status === 413) throw new HttpError(413, 'O arquivo excede o limite do armazenamento.');
      throw new HttpError(502, 'O armazenamento não aceitou o arquivo. Tente enviar novamente.');
    }
  }

  async download(bucket: string, path: string): Promise<Uint8Array> {
    const res = await fetch(`${this.url}/storage/v1/object/authenticated/${bucket}/${encodePath(path)}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new HttpError(502, 'Não foi possível ler a arte original no armazenamento.');
    return new Uint8Array(await res.arrayBuffer());
  }

  async remove(bucket: string, paths: string[]): Promise<void> {
    if (!paths.length) return;
    const res = await fetch(`${this.url}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: paths }),
    });
    if (!res.ok) throw new Error(`Storage DELETE ${res.status}: ${await res.text().catch(() => '')}`);
  }

  async signedUrls(bucket: string, paths: string[], expiresIn = 3600): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const unique = [...new Set(paths)];
    if (!unique.length) return out;
    const res = await fetch(`${this.url}/storage/v1/object/sign/${bucket}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ expiresIn, paths: unique }),
    });
    if (!res.ok) return out;
    const items = (await res.json()) as { path: string; signedURL: string | null; error: string | null }[];
    for (const item of items) {
      if (item.signedURL) out.set(item.path, `${this.url}/storage/v1${item.signedURL}`);
    }
    return out;
  }

  publicUrl(bucket: string, path: string): string {
    return `${this.url}/storage/v1/object/public/${bucket}/${encodePath(path)}`;
  }
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

async function restError(res: Response): Promise<HttpError> {
  const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
  const message = body.message || '';
  // Erros lançados pelas funções SQL (SQLSTATE PTxyz) já vêm em português.
  if (body.code && /^PT\d{3}$/.test(body.code)) return new HttpError(res.status, message);
  if (res.status === 401) return new HttpError(401, 'Sua sessão expirou. Entre novamente.');
  if (res.status === 403 || body.code === '42501') {
    return new HttpError(403, 'Sua conta não tem permissão administrativa. Peça ao responsável para liberar o acesso.');
  }
  if (body.code === '23514' || body.code === '22P02' || body.code === '22007') {
    return new HttpError(422, 'Algum valor não foi aceito pelo banco. Confira os campos e tente novamente.');
  }
  console.error('PostgREST', res.status, body);
  return new HttpError(502, 'O banco de dados não respondeu como esperado. Tente novamente.');
}
