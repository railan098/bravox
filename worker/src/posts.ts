import { displayStatus } from '../../shared/schedule';
import type { AdminPost, AdminSettings, PostRow, PostSettings, PostState, PostsResponse } from '../../shared/types';
import { parseSettings, validateImage, ValidationError, type ImageInfo } from '../../shared/validation';
import demoBytes from '../../assets/encarte-fim-de-semana.jpg';
import { HttpError, json, readJson } from './http';
import { getRenderer } from './images';
import { DISPLAY_BUCKET, ORIGINALS_BUCKET, Supabase } from './supabase';

export const DEMO_PATH = 'demo/fim-de-semana-de-ofertas.jpg';
const VISUAL_KEYS = ['fill_color', 'watermark', 'watermark_corner', 'watermark_width', 'watermark_opacity'] as const;

type Action = 'draft' | 'publish' | 'keep';

interface Context {
  now: string;
  is_admin: boolean;
  settings?: AdminSettings;
  demo_status?: 'pending' | 'imported' | 'removed';
}

async function requireAdmin(sb: Supabase): Promise<Context> {
  const ctx = await sb.rpc<Context>('bravox_admin_context');
  if (!ctx.is_admin) {
    throw new HttpError(403, 'Sua conta entrou, mas não tem permissão administrativa. Peça ao responsável para liberar o acesso.');
  }
  return ctx;
}

// ----------------------------------------------------------------- leitura

export async function listPosts(sb: Supabase, ctx?: Context): Promise<PostsResponse> {
  const context = ctx ?? (await requireAdmin(sb));
  const rows = await sb.rest<PostRow[]>('bravox_posts?select=*&order=position.asc,created_at.asc');
  const nowMs = Date.parse(context.now);
  const originals = await sb.signedUrls(ORIGINALS_BUCKET, rows.map((r) => r.original_path), 3600);
  const toAdmin = (r: PostRow): AdminPost => ({
    ...r,
    watermark_width: Number(r.watermark_width),
    watermark_opacity: Number(r.watermark_opacity),
    status: displayStatus(r, nowMs),
    original_url: originals.get(r.original_path) ?? null,
    display_url: r.display_path ? sb.publicUrl(DISPLAY_BUCKET, r.display_path) : null,
  });
  return {
    now: context.now,
    posts: rows.filter((r) => !r.is_demo).map(toAdmin),
    demo: rows.filter((r) => r.is_demo).map(toAdmin)[0] ?? null,
    demo_status: context.demo_status ?? 'pending',
    settings: context.settings as AdminSettings,
  };
}

// ----------------------------------------------------------- formulário

interface ParsedForm {
  meta: Record<string, unknown>;
  image: Uint8Array | null;
}

async function readForm(request: Request): Promise<ParsedForm> {
  const type = request.headers.get('Content-Type') || '';
  if (!type.includes('multipart/form-data')) throw new HttpError(415, 'Envie a publicação como formulário.');
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, 'Não foi possível ler o formulário enviado. Tente novamente.');
  }
  const rawMeta = form.get('meta');
  if (typeof rawMeta !== 'string') throw new HttpError(400, 'Dados da publicação ausentes.');
  let meta: Record<string, unknown>;
  try {
    meta = JSON.parse(rawMeta);
  } catch {
    throw new HttpError(400, 'Dados da publicação ilegíveis.');
  }
  const file = form.get('image');
  const image = file && typeof file !== 'string' ? new Uint8Array(await file.arrayBuffer()) : null;
  return { meta, image };
}

function readAction(meta: Record<string, unknown>, allowKeep: boolean): Action {
  const a = meta.action;
  if (a === 'draft' || a === 'publish' || (allowKeep && a === 'keep')) return a;
  throw new ValidationError('Escolha salvar como rascunho ou publicar na TV.', 'action');
}

const ext = (info: ImageInfo) => (info.type === 'png' ? 'png' : 'jpg');

async function render(original: Uint8Array, settings: PostSettings): Promise<Uint8Array> {
  try {
    return await getRenderer().render(original, settings);
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    console.error('Falha ao gerar o JPG', err);
    throw new HttpError(
      422,
      'Não foi possível gerar a imagem para a TV a partir deste arquivo. A versão anterior continua no ar. Exporte a arte novamente em JPG e tente de novo.',
    );
  }
}

/** Reserva o caminho (limpeza adiada) e envia. Se o banco não confirmar, o arquivo vira órfão e é apagado depois. */
async function reserveAndUpload(sb: Supabase, bucket: string, path: string, body: Uint8Array, mime: string): Promise<void> {
  await sb.rpc('bravox_reserve_upload', { p_bucket: bucket, p_path: path });
  await sb.upload(bucket, path, body, mime);
}

async function discard(sb: Supabase, uploads: { bucket: string; path: string }[]): Promise<void> {
  for (const u of uploads) {
    // Se falhar, a reserva feita antes do envio garante a limpeza posterior.
    await sb.remove(u.bucket, [u.path]).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- escrita

export async function createPost(sb: Supabase, request: Request): Promise<Response> {
  await requireAdmin(sb);
  const { meta, image } = await readForm(request);
  const action = readAction(meta, false);
  const settings = parseSettings(meta);
  if (!image) throw new ValidationError('Escolha a imagem da oferta (JPG ou PNG).', 'image');
  const info = validateImage(image);

  const id = crypto.randomUUID();
  const originalPath = `posts/${id}/${crypto.randomUUID()}.${ext(info)}`;
  const uploads: { bucket: string; path: string }[] = [];
  try {
    let displayPath: string | null = null;
    let displayJpg: Uint8Array | null = null;
    if (action === 'publish') displayJpg = await render(image, settings);

    await reserveAndUpload(sb, ORIGINALS_BUCKET, originalPath, image, info.mime);
    uploads.push({ bucket: ORIGINALS_BUCKET, path: originalPath });
    if (displayJpg) {
      displayPath = `posts/${id}/${crypto.randomUUID()}.jpg`;
      await reserveAndUpload(sb, DISPLAY_BUCKET, displayPath, displayJpg, 'image/jpeg');
      uploads.push({ bucket: DISPLAY_BUCKET, path: displayPath });
    }

    const [row] = await sb.rest<PostRow[]>('bravox_posts', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id,
        ...settings,
        state: action === 'publish' ? 'published' : 'draft',
        original_path: originalPath,
        original_width: info.width,
        original_height: info.height,
        display_path: displayPath,
      }),
    });
    return json({ post: row }, 201);
  } catch (err) {
    await discard(sb, uploads);
    throw err;
  }
}

export async function updatePost(sb: Supabase, request: Request, id: string): Promise<Response> {
  await requireAdmin(sb);
  const { meta, image } = await readForm(request);
  const action = readAction(meta, true);
  const revision = Number(meta.revision);
  if (!Number.isInteger(revision)) throw new HttpError(400, 'Revisão ausente. Recarregue a fila.');
  const settings = parseSettings(meta);

  const [current] = await sb.rest<PostRow[]>(`bravox_posts?id=eq.${encodeURIComponent(id)}&select=*`);
  if (!current) throw new HttpError(404, 'Publicação não encontrada. Ela pode ter sido removida.');
  if (current.revision !== revision) {
    throw new HttpError(409, 'Outra pessoa alterou esta publicação. Atualize a fila e refaça a edição.');
  }

  const nextState: PostState = action === 'keep' ? current.state : action === 'publish' ? 'published' : 'draft';
  const info = image ? validateImage(image) : null;
  const visualChanged =
    !!image ||
    VISUAL_KEYS.some((k) => String(settings[k]) !== String(current[k])) ||
    current.display_path === null;

  const patch: Record<string, unknown> = { ...settings, state: nextState };
  const uploads: { bucket: string; path: string }[] = [];
  try {
    if (nextState !== 'draft' && visualChanged) {
      const source = image ?? (await sb.download(ORIGINALS_BUCKET, current.original_path));
      // Gera antes de tocar no banco: se falhar, a versão anterior continua no ar.
      const jpg = await render(source, settings);
      const displayPath = `posts/${id}/${crypto.randomUUID()}.jpg`;
      await reserveAndUpload(sb, DISPLAY_BUCKET, displayPath, jpg, 'image/jpeg');
      uploads.push({ bucket: DISPLAY_BUCKET, path: displayPath });
      patch.display_path = displayPath;
    } else if (nextState === 'draft' && current.display_path) {
      patch.display_path = null;
    }

    if (image && info) {
      const originalPath = `posts/${id}/${crypto.randomUUID()}.${ext(info)}`;
      await reserveAndUpload(sb, ORIGINALS_BUCKET, originalPath, image, info.mime);
      uploads.push({ bucket: ORIGINALS_BUCKET, path: originalPath });
      patch.original_path = originalPath;
      patch.original_width = info.width;
      patch.original_height = info.height;
    }

    // Confirma no banco; só então a versão anterior entra na fila de limpeza.
    const row = await sb.rpc<PostRow>('bravox_update_post', { p_id: id, p_revision: revision, p_patch: patch });
    return json({ post: row });
  } catch (err) {
    await discard(sb, uploads);
    throw err;
  }
}

export async function setState(sb: Supabase, request: Request, id: string, state: 'paused' | 'published'): Promise<Response> {
  await requireAdmin(sb);
  const body = await readJson<{ revision?: number }>(request);
  const row = await sb.rpc<PostRow>('bravox_update_post', {
    p_id: id,
    p_revision: Number(body.revision),
    p_patch: { state },
  });
  return json({ post: row });
}

export async function duplicatePost(sb: Supabase, id: string): Promise<Response> {
  await requireAdmin(sb);
  const row = await sb.rpc<PostRow>('bravox_duplicate_post', { p_id: id });
  return json({ post: row }, 201);
}

export async function deletePost(sb: Supabase, request: Request, id: string): Promise<Response> {
  await requireAdmin(sb);
  const body = await readJson<{ revision?: number; confirm_title?: string }>(request);
  await sb.rpc('bravox_delete_post', {
    p_id: id,
    p_revision: Number(body.revision),
    p_confirm_title: String(body.confirm_title ?? ''),
  });
  return json({ ok: true });
}

export async function reorderPosts(sb: Supabase, request: Request): Promise<Response> {
  await requireAdmin(sb);
  const body = await readJson<{ ids?: unknown }>(request);
  if (!Array.isArray(body.ids) || !body.ids.every((x) => typeof x === 'string')) {
    throw new HttpError(400, 'Ordem inválida.');
  }
  await sb.rpc('bravox_reorder_posts', { p_ids: body.ids });
  return json({ ok: true });
}

// ---------------------------------------------------------------- exemplo

/**
 * Importa o encarte de exemplo uma única vez. Seguro com dois administradores
 * ao mesmo tempo: caminho fixo no Storage, id fixo e trava no banco.
 */
export async function ensureDemo(sb: Supabase): Promise<Response> {
  const ctx = await requireAdmin(sb);
  if (ctx.demo_status !== 'pending') return json({ status: ctx.demo_status });
  const bytes = new Uint8Array(demoBytes);
  const info = validateImage(bytes);
  await sb.rpc('bravox_reserve_upload', { p_bucket: ORIGINALS_BUCKET, p_path: DEMO_PATH });
  await sb.upload(ORIGINALS_BUCKET, DEMO_PATH, bytes, info.mime, true);
  const status = await sb.rpc<string>('bravox_demo_finish', {
    p_path: DEMO_PATH,
    p_width: info.width,
    p_height: info.height,
  });
  return json({ status });
}

export async function restoreDemo(sb: Supabase): Promise<Response> {
  await requireAdmin(sb);
  await sb.rpc<string>('bravox_demo_restore');
  return ensureDemo(sb);
}

// ---------------------------------------------------------------- limpeza

interface CleanupRow {
  id: number;
  bucket: string;
  path: string;
}

/** Apaga arquivos substituídos/órfãos em pequenos lotes. Falhas são repetidas depois. */
export async function runCleanup(sb: Supabase): Promise<void> {
  try {
    const rows = await sb.rpc<CleanupRow[]>('bravox_cleanup_claim', { p_limit: 10 });
    const byBucket = new Map<string, CleanupRow[]>();
    for (const r of rows) byBucket.set(r.bucket, [...(byBucket.get(r.bucket) ?? []), r]);
    for (const [bucket, items] of byBucket) {
      const ids = items.map((i) => i.id);
      try {
        await sb.remove(bucket, items.map((i) => i.path));
        await sb.rpc('bravox_cleanup_done', { p_ids: ids });
      } catch (err) {
        await sb.rpc('bravox_cleanup_done', { p_ids: ids, p_error: String(err) }).catch(() => undefined);
      }
    }
  } catch (err) {
    console.warn('Limpeza adiada', err);
  }
}
