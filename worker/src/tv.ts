import type { PlaylistItem, PlaylistResponse } from '../../shared/types';
import type { Env } from './env';
import { json } from './http';
import { DISPLAY_BUCKET, Supabase } from './supabase';

interface RawPlaylist {
  now: string;
  items: (Omit<PlaylistItem, 'url'> & { path: string })[];
}

/** Programação pública: consulta anônima via função SQL restrita. */
export async function loadPlaylist(env: Env): Promise<PlaylistResponse> {
  const sb = new Supabase(env);
  const raw = await sb.rpc<RawPlaylist>('bravox_tv_playlist');
  // Datas normalizadas em ISO com milissegundos e "Z": navegadores antigos
  // de TV não entendem microssegundos nem "+00:00".
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);
  return {
    now: iso(raw.now) as string,
    items: raw.items.map(({ path, ends_at, ...item }) => ({
      ...item,
      ends_at: iso(ends_at),
      url: sb.publicUrl(DISPLAY_BUCKET, path),
    })),
  };
}

export async function playlistResponse(env: Env): Promise<Response> {
  try {
    return json(await loadPlaylist(env));
  } catch (err) {
    console.error('Falha ao montar a programação', err);
    return json({ error: 'Programação indisponível no momento.' }, 503);
  }
}

/**
 * Entrega a página da TV já com a programação embutida e a primeira arte
 * em preload, para exibi-la o mais cedo possível.
 */
export async function tvPage(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const assetUrl = new URL('/tv/', url.origin);
  const asset = await env.ASSETS.fetch(new Request(assetUrl, { headers: request.headers }));
  if (!asset.ok) return asset;

  let playlist: PlaylistResponse | null = null;
  try {
    playlist = await loadPlaylist(env);
  } catch {
    playlist = null; // o player busca sozinho em seguida
  }

  const headers = new Headers(asset.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.delete('Content-Length');
  headers.delete('ETag');

  const first = playlist?.items[0]?.url;
  // "<" escapado para impedir o fechamento antecipado do <script>.
  const inline = playlist ? JSON.stringify(playlist).replace(/</g, '\\u003c') : 'null';

  return new HTMLRewriter()
    .on('head', {
      element(el) {
        if (first) el.append(`<link rel="preload" as="image" href="${first.replace(/"/g, '&quot;')}">`, { html: true });
      },
    })
    .on('script#bravox-initial', {
      element(el) {
        el.setInnerContent(`window.BRAVOX_INITIAL=${inline};`, { html: true });
      },
    })
    .transform(new Response(asset.body, { status: 200, headers }));
}
