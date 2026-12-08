// Teste de ponta a ponta da API contra um Worker rodando (wrangler dev) e um
// Supabase real (local ou de homologação).
//
//   BASE_URL=http://127.0.0.1:8787 SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... \
//   ADMIN_EMAIL=... ADMIN_PASSWORD=... USER_EMAIL=... USER_PASSWORD=... node --test tests/e2e/api.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8787';
const SB = process.env.SUPABASE_URL;
const PK = process.env.SUPABASE_PUBLISHABLE_KEY;
const ADMIN = { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
const USER = { email: process.env.USER_EMAIL, password: process.env.USER_PASSWORD };
const encarte = readFileSync(new URL('../../assets/encarte-fim-de-semana.jpg', import.meta.url));

class Client {
  cookie = '';
  csrf = '';
  async call(path, { method = 'GET', json, form, headers = {}, csrf = true } = {}) {
    const h = new Headers(headers);
    h.set('Origin', h.get('Origin') ?? BASE);
    if (this.cookie) h.set('Cookie', this.cookie);
    if (csrf && method !== 'GET' && this.csrf) h.set('X-CSRF-Token', this.csrf);
    let body;
    if (json !== undefined) {
      h.set('Content-Type', 'application/json');
      body = JSON.stringify(json);
    } else if (form) body = form;
    const res = await fetch(BASE + path, { method, headers: h, body, redirect: 'manual' });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) {
      const [pair] = c.split(';');
      this.cookie = pair.endsWith('=') ? '' : pair;
    }
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  }
  async login({ email, password }) {
    const r = await this.call('/api/auth/login', { method: 'POST', json: { email, password } });
    if (r.data?.csrf) this.csrf = r.data.csrf;
    return r;
  }
}

function settings(over = {}) {
  return {
    title: 'Encarte teste',
    seconds: 8,
    transition: 'fade',
    transition_ms: 600,
    starts_at: null,
    ends_at: null,
    watermark: 'off',
    watermark_corner: 'bottom-right',
    watermark_width: 14,
    watermark_opacity: 0.9,
    fill_color: 'tomato',
    ...over,
  };
}

function form(meta, image) {
  const f = new FormData();
  f.set('meta', JSON.stringify(meta));
  if (image) f.set('image', new Blob([image], { type: 'image/jpeg' }), 'encarte.jpg');
  return f;
}

const playlist = async () => (await fetch(`${BASE}/api/playlist`)).json();
const admin = new Client();
let postId;
let revision;

test('anônimo: playlist pública e nada além dela', async () => {
  const p = await playlist();
  assert.ok(Array.isArray(p.items));
  assert.match(p.now, /Z$/);

  const anon = new Client();
  assert.equal((await anon.call('/api/posts')).status, 401);
  assert.equal((await anon.call('/api/posts', { method: 'POST', form: form({}) })).status, 401);

  if (SB && PK) {
    // Tabelas e funções administrativas fechadas ao papel anônimo.
    const rest = await fetch(`${SB}/rest/v1/bravox_posts?select=*`, { headers: { apikey: PK } });
    assert.ok([401, 403, 404].includes(rest.status), `REST anônimo deveria falhar, veio ${rest.status}`);
    const rpc = await fetch(`${SB}/rest/v1/rpc/bravox_update_post`, {
      method: 'POST',
      headers: { apikey: PK, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_id: '00000000-0000-4000-8000-00000000b0a0', p_revision: 1, p_patch: {} }),
    });
    assert.ok([401, 403, 404].includes(rpc.status), `RPC anônimo deveria falhar, veio ${rpc.status}`);
    const list = await fetch(`${SB}/storage/v1/object/list/bravox-originals`, {
      method: 'POST',
      headers: { apikey: PK, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: '' }),
    });
    const files = list.ok ? await list.json() : [];
    assert.equal(files.length, 0, 'originais não podem ser listados anonimamente');
  }
});

test('login: senha errada e usuário sem privilégio', async () => {
  const c = new Client();
  const bad = await c.login({ email: ADMIN.email, password: 'errada-123' });
  assert.equal(bad.status, 401);
  assert.equal(bad.data.error, 'E-mail ou senha incorretos.');

  const u = new Client();
  const ok = await u.login(USER);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.is_admin, false);
  const posts = await u.call('/api/posts');
  assert.equal(posts.status, 403);
  const create = await u.call('/api/posts', { method: 'POST', form: form({ ...settings(), action: 'publish' }, encarte) });
  assert.equal(create.status, 403);

  if (SB && PK) {
    // Mesmo com o JWT dele direto no Supabase, nada aparece (RLS).
    const t = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: PK, 'Content-Type': 'application/json' },
      body: JSON.stringify(USER),
    }).then((r) => r.json());
    const rows = await fetch(`${SB}/rest/v1/bravox_posts?select=id`, {
      headers: { apikey: PK, Authorization: `Bearer ${t.access_token}` },
    }).then((r) => r.json());
    assert.deepEqual(rows, []);
    const ins = await fetch(`${SB}/rest/v1/bravox_admins`, {
      method: 'POST',
      headers: { apikey: PK, Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: t.user.id }),
    });
    assert.ok(ins.status >= 400, 'usuário comum não pode se promover a administrador');
  }
});

test('admin: entra, sessão persiste e CSRF/origem são exigidos', async () => {
  const r = await admin.login(ADMIN);
  assert.equal(r.status, 200);
  assert.equal(r.data.is_admin, true);
  assert.ok(admin.cookie.startsWith('__Host-bravox_session='));

  const s = await admin.call('/api/auth/session');
  assert.equal(s.data.authenticated, true);
  assert.equal(s.data.csrf, admin.csrf);

  const noToken = await admin.call('/api/posts/reorder', { method: 'POST', json: { ids: [] }, csrf: false });
  assert.equal(noToken.status, 403);
  const evil = await admin.call('/api/posts/reorder', { method: 'POST', json: { ids: [] }, headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  const forged = new Client();
  forged.cookie = admin.cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
  assert.equal((await forged.call('/api/posts')).status, 401);
});

test('exemplo: importação idempotente com chamadas simultâneas, fora da TV', async () => {
  const results = await Promise.all([1, 2, 3].map(() => admin.call('/api/demo/ensure', { method: 'POST' })));
  for (const r of results) assert.equal(r.status, 200, JSON.stringify(r.data));
  const list = await admin.call('/api/posts');
  assert.equal(list.data.demo?.title, 'Fim de semana de ofertas — exemplo');
  assert.equal(list.data.demo.state, 'draft');
  assert.equal(list.data.demo.watermark, 'off');
  assert.ok(list.data.demo.original_url);
  assert.ok(!list.data.posts.some((p) => p.is_demo));
  const publishDemo = await admin.call(`/api/posts/${list.data.demo.id}/resume`, {
    method: 'POST',
    json: { revision: list.data.demo.revision },
  });
  assert.equal(publishDemo.status, 422);
  assert.ok(!(await playlist()).items.some((i) => i.id === list.data.demo.id));
});

test('validação: arquivo falso, título vazio e datas invertidas', async () => {
  const fake = Buffer.from('isto não é uma imagem, só tem extensão .jpg');
  const r1 = await admin.call('/api/posts', { method: 'POST', form: form({ ...settings(), action: 'publish' }, fake) });
  assert.equal(r1.status, 422);
  assert.match(r1.data.error, /JPG ou PNG válido/);
  const r2 = await admin.call('/api/posts', { method: 'POST', form: form({ ...settings({ title: ' ' }), action: 'draft' }, encarte) });
  assert.equal(r2.status, 422);
  assert.equal(r2.data.field, 'title');
  const r3 = await admin.call('/api/posts', {
    method: 'POST',
    form: form({ ...settings({ starts_at: '2027-01-02T10:00:00-03:00', ends_at: '2027-01-01T10:00:00-03:00' }), action: 'draft' }, encarte),
  });
  assert.equal(r3.status, 422);
  assert.equal(r3.data.field, 'ends_at');
});

test('publicar: JPG 1366×768 público e oferta na playlist', async () => {
  const r = await admin.call('/api/posts', {
    method: 'POST',
    form: form({ ...settings({ title: 'Encarte E2E', transition: 'slide-left' }), action: 'publish' }, encarte),
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  postId = r.data.post.id;
  revision = r.data.post.revision;
  const p = await playlist();
  const item = p.items.find((i) => i.id === postId);
  assert.ok(item, 'oferta publicada deve aparecer na playlist');
  assert.equal(item.transition, 'slide-left');
  assert.deepEqual(Object.keys(item).sort(), ['ends_at', 'id', 'seconds', 'transition', 'transition_ms', 'url'].sort());
  const img = await fetch(item.url);
  assert.equal(img.status, 200);
  const bytes = new Uint8Array(await img.arrayBuffer());
  assert.equal(bytes[0], 0xff);
  assert.equal(bytes[1], 0xd8);
});

test('editar: marca-d’água gera nova versão e a anterior é limpa', async () => {
  const before = (await playlist()).items.find((i) => i.id === postId).url;
  const r = await admin.call(`/api/posts/${postId}`, {
    method: 'PATCH',
    form: form({ ...settings({ title: 'Encarte E2E', watermark: 'color', watermark_corner: 'top-left' }), action: 'keep', revision }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.post.revision > revision);
  const after = (await playlist()).items.find((i) => i.id === postId).url;
  assert.notEqual(after, before);

  // Revisão antiga: conflito, nada muda.
  const stale = await admin.call(`/api/posts/${postId}`, {
    method: 'PATCH',
    form: form({ ...settings({ title: 'Outro título' }), action: 'keep', revision }),
  });
  assert.equal(stale.status, 409);
  revision = r.data.post.revision;

  // A limpeza roda em segundo plano após escritas e leituras da fila.
  await admin.call('/api/posts');
  let gone = false;
  for (let i = 0; i < 10 && !gone; i++) {
    await new Promise((res) => setTimeout(res, 500));
    await admin.call('/api/posts');
    gone = (await fetch(before)).status >= 400;
  }
  assert.ok(gone, 'a versão anterior do JPG deveria ter sido apagada');
});

test('fila: reordenar, duplicar, pausar e retomar', async () => {
  const dup = await admin.call(`/api/posts/${postId}/duplicate`, { method: 'POST' });
  assert.equal(dup.status, 201);
  assert.equal(dup.data.post.state, 'draft');
  let list = (await admin.call('/api/posts')).data.posts;
  const ids = list.map((p) => p.id);
  const reversed = [...ids].reverse();
  assert.equal((await admin.call('/api/posts/reorder', { method: 'POST', json: { ids: reversed } })).status, 200);
  list = (await admin.call('/api/posts')).data.posts;
  assert.deepEqual(list.map((p) => p.id), reversed);
  assert.equal(
    (await admin.call('/api/posts/reorder', { method: 'POST', json: { ids: reversed.slice(1) } })).status,
    409,
    'ordem incompleta deve ser recusada',
  );

  // Reordenar não invalida a revisão de quem está editando.
  const current = list.find((p) => p.id === postId);
  assert.equal(current.revision, revision);

  const pause = await admin.call(`/api/posts/${postId}/pause`, { method: 'POST', json: { revision } });
  assert.equal(pause.status, 200);
  revision = pause.data.post.revision;
  assert.ok(!(await playlist()).items.some((i) => i.id === postId));
  const resume = await admin.call(`/api/posts/${postId}/resume`, { method: 'POST', json: { revision } });
  assert.equal(resume.status, 200);
  revision = resume.data.post.revision;
  assert.ok((await playlist()).items.some((i) => i.id === postId));

  await admin.call(`/api/posts/${dup.data.post.id}`, {
    method: 'DELETE',
    json: { revision: dup.data.post.revision, confirm_title: dup.data.post.title },
  });
});

test('validade: oferta vencida sai da playlist; agendada ainda não entra', async () => {
  const past = new Date(Date.now() - 3600e3).toISOString();
  const soon = new Date(Date.now() + 3 * 3600e3).toISOString();
  const r = await admin.call(`/api/posts/${postId}`, {
    method: 'PATCH',
    form: form({ ...settings({ title: 'Encarte E2E', watermark: 'color', watermark_corner: 'top-left', ends_at: past }), action: 'keep', revision }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  revision = r.data.post.revision;
  assert.ok(!(await playlist()).items.some((i) => i.id === postId));
  assert.equal((await admin.call('/api/posts')).data.posts.find((p) => p.id === postId).status, 'ended');

  const r2 = await admin.call(`/api/posts/${postId}`, {
    method: 'PATCH',
    form: form({ ...settings({ title: 'Encarte E2E', watermark: 'color', watermark_corner: 'top-left', starts_at: soon }), action: 'keep', revision }),
  });
  assert.equal(r2.status, 200);
  revision = r2.data.post.revision;
  assert.ok(!(await playlist()).items.some((i) => i.id === postId));
  assert.equal((await admin.call('/api/posts')).data.posts.find((p) => p.id === postId).status, 'scheduled');
});

test('remover: exige o título exato', async () => {
  const wrong = await admin.call(`/api/posts/${postId}`, { method: 'DELETE', json: { revision, confirm_title: 'encarte e2e' } });
  assert.equal(wrong.status, 422);
  const ok = await admin.call(`/api/posts/${postId}`, { method: 'DELETE', json: { revision, confirm_title: 'Encarte E2E' } });
  assert.equal(ok.status, 200);
  assert.ok(!(await admin.call('/api/posts')).data.posts.some((p) => p.id === postId));
});

test('exemplo removido só volta por ação explícita', async () => {
  let list = (await admin.call('/api/posts')).data;
  const demo = list.demo;
  await admin.call(`/api/posts/${demo.id}`, { method: 'DELETE', json: { revision: demo.revision, confirm_title: demo.title } });
  await admin.call('/api/demo/ensure', { method: 'POST' });
  list = (await admin.call('/api/posts')).data;
  assert.equal(list.demo, null);
  assert.equal(list.demo_status, 'removed');
  const restored = await admin.call('/api/demo/restore', { method: 'POST' });
  assert.equal(restored.status, 200);
  list = (await admin.call('/api/posts')).data;
  assert.equal(list.demo?.title, 'Fim de semana de ofertas — exemplo');
});

test('sair: encerra a sessão', async () => {
  const r = await admin.call('/api/auth/logout', { method: 'POST' });
  assert.equal(r.status, 200);
  assert.equal(admin.cookie, '');
  assert.equal((await admin.call('/api/posts')).status, 401);
});
