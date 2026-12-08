import type { DisplayStatus, PostState } from './types';

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  draft: 'Rascunho',
  scheduled: 'Agendado',
  live: 'Em exibição',
  paused: 'Pausado',
  ended: 'Encerrado',
};

/** Estado mostrado ao operador, derivado da intenção gravada e das datas. */
export function displayStatus(
  post: { state: PostState; starts_at: string | null; ends_at: string | null },
  nowMs: number,
): DisplayStatus {
  if (post.state === 'draft') return 'draft';
  if (post.ends_at && Date.parse(post.ends_at) <= nowMs) return 'ended';
  if (post.state === 'paused') return 'paused';
  if (post.starts_at && Date.parse(post.starts_at) > nowMs) return 'scheduled';
  return 'live';
}

/** Verdadeiro quando a publicação entra na programação pública agora. */
export function isOnAir(
  post: { state: PostState; is_demo?: boolean; starts_at: string | null; ends_at: string | null },
  nowMs: number,
): boolean {
  return !post.is_demo && displayStatus(post, nowMs) === 'live';
}
