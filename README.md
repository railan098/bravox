# Painel de ofertas — Mercearia Bravox

A equipe publica ofertas pelo celular, confere a prévia 16:9 e coloca na TV da loja sem usar o controle remoto.

| Rota | Tecnologia | Papel |
|---|---|---|
| `/admin` | Next.js + React + TypeScript (exportação estática) | Painel do operador |
| `/tv` | Astro + player ES5 escrito à mão | Página da TV (sem React, Next ou SDK do Supabase) |
| `/api` | Cloudflare Worker (TypeScript), mesma origem | Login, permissões, publicação, programação |
| — | Supabase Auth, Postgres (RLS) e Storage | Usuários, fila, agendamentos e arquivos |

O JPG final de 1366 × 768 é gerado no Worker com MozJPEG/PNG em WebAssembly (jSquash) e composição em TypeScript (`shared/raster.ts`). Não usa Sharp nem Cloudflare Images. A prévia do admin usa a mesma função de layout (`shared/layout.ts`).

> **Plano da Cloudflare:** gerar o JPG consome de 0,3 a 0,6 s de CPU. O plano Workers Free limita cada requisição a 10 ms, então publicar ou editar arte exige **Workers Paid**. Nesse plano, descomente `limits` no `wrangler.jsonc`. Login, fila, pausa, reordenação e `/tv` funcionam nos dois planos.

## 1. Supabase

1. No **SQL Editor**, execute em ordem os arquivos de `supabase/migrations/`:
   `20261208000001_schema.sql` → `20261208000002_security.sql` → `20261208000003_functions.sql`.
   Eles criam tabelas, RLS, os buckets `bravox-originals` (privado) e `bravox-display` (público) e as funções.
2. **Primeiro administrador:** em Authentication → Users → *Add user*, crie o e-mail e a senha do operador com *Auto Confirm*. Depois, no SQL Editor:
   ```sql
   insert into public.bravox_admins (user_id)
   select id from auth.users where email = 'operador@exemplo.com';
   ```
   Uma conta que não está em `bravox_admins` consegue entrar, mas não vê nem altera nada.
3. Em Authentication → Sign In / Providers, desative *Allow new users to sign up*. Assim, só entram contas convidadas.

## 2. Execução local

```bash
npm install
cp .dev.vars.example .dev.vars   # preencha os 3 valores (veja os comentários)
npm run build                    # admin + TV → dist/
npm run dev                      # http://localhost:8787/admin/  e  /tv
```

`SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY` ficam em Project Settings → API Keys. `SESSION_SECRET`: `openssl rand -hex 32`. A chave secreta do Supabase **não** é usada pelo app: as ações administrativas usam o JWT do operador.

## 3. Cloudflare (homologação)

O site atual (`bravox-br.pages.dev`, Cloudflare Pages) não é alterado. O painel roda em um Worker separado:

```bash
npx wrangler login
npx wrangler secret put SUPABASE_URL --env homolog
npx wrangler secret put SUPABASE_PUBLISHABLE_KEY --env homolog
npx wrangler secret put SESSION_SECRET --env homolog
npm run deploy:homolog           # → https://bravox-painel-homolog.<conta>.workers.dev
```

Os segredos também podem ser cadastrados no painel: Workers & Pages → `bravox-painel-homolog` → Settings → Variables and Secrets. Depois de validar, aponte o domínio da loja em Settings → Domains & Routes.

## 4. Segurança

- A sessão fica em um cookie `__Host-` HttpOnly, Secure e SameSite=Strict, cifrado com AES-GCM. O navegador nunca recebe os tokens do Supabase.
- Toda escrita exige o cabeçalho `X-CSRF-Token` e uma origem igual à do painel. O login também confere a origem.
- O papel anônimo só executa `bravox_tv_playlist()`, que devolve apenas id, URL, tempo, transição e validade das ofertas publicadas e vigentes.
- A edição grava a revisão lida: se outra pessoa alterou antes, a API devolve 409 e nada muda. A reordenação acontece numa única transação.
- Ao substituir uma arte, o servidor gera e envia o novo JPG, confirma no banco e só então agenda a limpeza da versão anterior. Todo envio é reservado antes em `bravox_storage_cleanup`, então órfãos de falhas parciais são apagados depois.

## 5. Testes

```bash
npm run typecheck && npm test            # unitários: validação, layout, JPG, sessão/CSRF, player ES5
# Ponta a ponta (Worker rodando + Supabase real ou local):
BASE_URL=http://127.0.0.1:8787 SUPABASE_URL=… SUPABASE_PUBLISHABLE_KEY=… \
ADMIN_EMAIL=… ADMIN_PASSWORD=… USER_EMAIL=… USER_PASSWORD=… \
  node --test --test-concurrency=1 tests/e2e/api.test.mjs && node tests/e2e/browser.mjs
```

Para testar sem tocar no projeto real: `npx supabase start` (Docker) aplica as migrations localmente.

## 6. Roteiro de 5 minutos na Philco PTV32N5SE10HVA

1. **0:00** Abra o navegador da TV em `…/tv`. Com a fila vazia, a tela fica vermelha com a logo Bravox. Aperte qualquer seta: o botão “Tela cheia” aparece focado. Aperte OK. Se a TV recusar, a reprodução continua; anote se a barra de endereço sumiu.
2. **1:00** No celular, publique duas artes, uma horizontal e o encarte vertical, com transições diferentes. Em até 30 s mais o tempo do slide atual, elas entram na TV.
3. **2:00** Da posição dos clientes, confira se preços, datas e rodapé estão inteiros e legíveis e se a marca-d'água não cobre informação.
4. **3:00** Pause uma oferta e confirme que ela sai em até 30 s. Depois crie uma com término para daqui a 2 minutos.
5. **4:00** Tire o cabo de rede ou desligue o Wi-Fi: a TV continua exibindo, e a oferta vencida sai no horário. Reconecte e confirme que novas alterações voltam a aparecer.

A abertura automática ao ligar a TV e a ocultação da barra de endereço dependem do firmware v.1.5.1 e só podem ser confirmadas no aparelho.
