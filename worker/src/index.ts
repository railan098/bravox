import { assertEnv, type Env } from './env';
import { errorResponse, HttpError, json, readJson } from './http';
import {
  createPost,
  deletePost,
  duplicatePost,
  ensureDemo,
  listPosts,
  reorderPosts,
  restoreDemo,
  runCleanup,
  setState,
  updatePost,
} from './posts';
import {
  assertCsrf,
  assertSameOrigin,
  clearSessionCookie,
  COOKIE_NAME,
  jwtExpiry,
  newCsrfToken,
  openSession,
  readCookie,
  sealSession,
  sessionCookie,
  type SessionData,
} from './session';
import { Supabase, type AuthTokens } from './supabase';
import { playlistResponse, tvPage } from './tv';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const POST_ROUTE = new RegExp(`^/api/posts/(${UUID})(?:/(duplicate|pause|resume))?$`);

function sessionFromTokens(tokens: AuthTokens, previous?: SessionData): SessionData {
  return {
    v: 1,
    at: tokens.access_token,
    rt: tokens.refresh_token,
    exp: tokens.expires_at ?? jwtExpiry(tokens.access_token),
    uid: tokens.user.id,
    email: tokens.user.email ?? previous?.email ?? '',
    csrf: previous?.csrf ?? newCsrfToken(),
    iat: previous?.iat ?? Math.floor(Date.now() / 1000),
  };
}

interface Loaded {
  session: SessionData;
  /** Set-Cookie a anexar quando a sessão foi renovada. */
  setCookie?: string;
}

/** Lê o cookie cifrado e renova o access token quando estiver para vencer. */
async function loadSession(request: Request, env: Env): Promise<Loaded | null> {
  const raw = readCookie(request, COOKIE_NAME);
  if (!raw) return null;
  const session = await openSession(raw, env.SESSION_SECRET);
  if (!session) return null;
  const now = Math.floor(Date.now() / 1000);
  if (session.exp - now > 60) return { session };

  const tokens = await new Supabase(env).refresh(session.rt);
  if (!tokens) return null;
  const renewed = sessionFromTokens(tokens, session);
  return { session: renewed, setCookie: sessionCookie(await sealSession(renewed, env.SESSION_SECRET)) };
}

function withCookie(res: Response, cookie?: string): Response {
  if (!cookie) return res;
  const out = new Response(res.body, res);
  out.headers.append('Set-Cookie', cookie);
  return out;
}

async function handleApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  // ---------------------------------------------------------- público
  if (pathname === '/api/playlist' && method === 'GET') return playlistResponse(env);
  if (pathname === '/api/health' && method === 'GET') return json({ ok: true, now: new Date().toISOString() });

  // ------------------------------------------------------------- login
  if (pathname === '/api/auth/login' && method === 'POST') {
    assertSameOrigin(request);
    const body = await readJson<{ email?: string; password?: string }>(request);
    const email = String(body.email ?? '').trim();
    const password = String(body.password ?? '');
    if (!email || !password) throw new HttpError(422, 'Informe e-mail e senha.');
    const tokens = await new Supabase(env).signIn(email, password);
    const session = sessionFromTokens(tokens);
    const sb = new Supabase(env, session.at);
    const ctxInfo = await sb.rpc<{ is_admin: boolean }>('bravox_admin_context');
    return json(
      { authenticated: true, email: session.email, is_admin: ctxInfo.is_admin, csrf: session.csrf },
      200,
      { 'Set-Cookie': sessionCookie(await sealSession(session, env.SESSION_SECRET)) },
    );
  }

  const loaded = await loadSession(request, env);

  if (pathname === '/api/auth/session' && method === 'GET') {
    if (!loaded) {
      return json({ authenticated: false }, 200, request.headers.has('Cookie') ? { 'Set-Cookie': clearSessionCookie() } : {});
    }
    const sb = new Supabase(env, loaded.session.at);
    const info = await sb.rpc<{ is_admin: boolean }>('bravox_admin_context');
    return withCookie(
      json({ authenticated: true, email: loaded.session.email, is_admin: info.is_admin, csrf: loaded.session.csrf }),
      loaded.setCookie,
    );
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    if (loaded) {
      assertCsrf(request, loaded.session);
      await new Supabase(env, loaded.session.at).signOut();
    } else {
      assertSameOrigin(request);
    }
    return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
  }

  // ------------------------------------------------------ administrativo
  if (!loaded) {
    return json({ error: 'Sua sessão expirou. Entre novamente.' }, 401, { 'Set-Cookie': clearSessionCookie() });
  }
  const { session, setCookie } = loaded;
  const sb = new Supabase(env, session.at);
  if (method !== 'GET') assertCsrf(request, session);

  let res: Response | null = null;
  if (pathname === '/api/posts' && method === 'GET') {
    res = json(await listPosts(sb));
    ctx.waitUntil(runCleanup(sb));
  } else if (pathname === '/api/posts' && method === 'POST') {
    res = await createPost(sb, request);
  } else if (pathname === '/api/posts/reorder' && method === 'POST') {
    res = await reorderPosts(sb, request);
  } else if (pathname === '/api/demo/ensure' && method === 'POST') {
    res = await ensureDemo(sb);
  } else if (pathname === '/api/demo/restore' && method === 'POST') {
    res = await restoreDemo(sb);
  } else {
    const m = POST_ROUTE.exec(pathname);
    if (m) {
      const [, id, action] = m;
      if (!action && method === 'PATCH') res = await updatePost(sb, request, id);
      else if (!action && method === 'DELETE') res = await deletePost(sb, request, id);
      else if (action === 'duplicate' && method === 'POST') res = await duplicatePost(sb, id);
      else if (action === 'pause' && method === 'POST') res = await setState(sb, request, id, 'paused');
      else if (action === 'resume' && method === 'POST') res = await setState(sb, request, id, 'published');
    }
  }
  if (!res) throw new HttpError(404, 'Rota não encontrada.');
  if (method !== 'GET') ctx.waitUntil(runCleanup(sb));
  return withCookie(res, setCookie);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/') return Response.redirect(new URL('/admin/', url.origin).toString(), 302);
      if (url.pathname === '/tv' || url.pathname === '/tv/') {
        assertEnv(env);
        return await tvPage(request, env);
      }
      if (url.pathname.startsWith('/api/')) {
        assertEnv(env);
        return await handleApi(request, env, ctx);
      }
      return env.ASSETS.fetch(request);
    } catch (err) {
      return errorResponse(err);
    }
  },
} satisfies ExportedHandler<Env>;
