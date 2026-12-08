import type { PostSettings, PostsResponse, SessionInfo } from '../../shared/types';

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly field?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

let csrfToken = '';

export function setCsrf(token: string | undefined): void {
  csrfToken = token ?? '';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.method && init.method !== 'GET') headers.set('X-CSRF-Token', csrfToken);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Verifique a internet e tente novamente.');
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string; field?: string }) | null;
  if (!res.ok) {
    throw new ApiError(res.status, body?.error || `O servidor respondeu com erro ${res.status}. Tente novamente.`, body?.field);
  }
  return body as T;
}

const jsonInit = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});

export type SaveAction = 'draft' | 'publish' | 'keep';

function postForm(settings: PostSettings, action: SaveAction, image: File | null, revision?: number): FormData {
  const form = new FormData();
  form.set('meta', JSON.stringify({ ...settings, action, revision }));
  if (image) form.set('image', image, image.name);
  return form;
}

export const api = {
  session: () => request<SessionInfo>('/auth/session'),
  login: (email: string, password: string) => request<SessionInfo>('/auth/login', jsonInit('POST', { email, password })),
  logout: () => request<{ ok: true }>('/auth/logout', { method: 'POST' }),

  posts: () => request<PostsResponse>('/posts'),
  create: (settings: PostSettings, action: 'draft' | 'publish', image: File) =>
    request<{ post: unknown }>('/posts', { method: 'POST', body: postForm(settings, action, image) }),
  update: (id: string, revision: number, settings: PostSettings, action: SaveAction, image: File | null) =>
    request<{ post: unknown }>(`/posts/${id}`, { method: 'PATCH', body: postForm(settings, action, image, revision) }),
  duplicate: (id: string) => request<{ post: unknown }>(`/posts/${id}/duplicate`, { method: 'POST' }),
  pause: (id: string, revision: number) => request(`/posts/${id}/pause`, jsonInit('POST', { revision })),
  resume: (id: string, revision: number) => request(`/posts/${id}/resume`, jsonInit('POST', { revision })),
  remove: (id: string, revision: number, confirmTitle: string) =>
    request(`/posts/${id}`, jsonInit('DELETE', { revision, confirm_title: confirmTitle })),
  reorder: (ids: string[]) => request('/posts/reorder', jsonInit('POST', { ids })),
  ensureDemo: () => request<{ status: string }>('/demo/ensure', { method: 'POST' }),
  restoreDemo: () => request<{ status: string }>('/demo/restore', { method: 'POST' }),
};
