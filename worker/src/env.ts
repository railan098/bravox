export interface Env {
  /** URL do projeto Supabase, ex.: https://abcd.supabase.co */
  SUPABASE_URL: string;
  /** Chave publicável (sb_publishable_…). Nunca use a chave secreta aqui. */
  SUPABASE_PUBLISHABLE_KEY: string;
  /** Segredo aleatório (32+ caracteres) que cifra o cookie de sessão. */
  SESSION_SECRET: string;
  ASSETS: Fetcher;
}

export function assertEnv(env: Env): void {
  const missing = (['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SESSION_SECRET'] as const).filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(`Configuração ausente no Worker: ${missing.join(', ')}. Veja .dev.vars.example.`);
  }
  if (env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET precisa ter pelo menos 32 caracteres.');
  if (/^sb_secret_/.test(env.SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error('SUPABASE_PUBLISHABLE_KEY recebeu uma chave secreta. Use a chave publicável.');
  }
}
