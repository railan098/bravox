-- Mercearia Bravox — 1/4: tabelas, restrições e gatilhos.
-- Aplique os arquivos desta pasta em ordem, no SQL Editor do Supabase.

create extension if not exists pgcrypto;

-- Operadores com permissão administrativa. Estar autenticado não basta:
-- o usuário precisa constar nesta tabela.
create table if not exists public.bravox_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Configurações visuais padrão usadas ao criar uma publicação.
create table if not exists public.bravox_settings (
  id                    smallint primary key default 1 check (id = 1),
  default_seconds       integer  not null default 10  check (default_seconds between 3 and 120),
  default_transition    text     not null default 'fade'
                        check (default_transition in ('cut', 'fade', 'slide-left', 'slide-right')),
  default_transition_ms integer  not null default 800 check (default_transition_ms between 0 and 2000),
  default_watermark     text     not null default 'white' check (default_watermark in ('off', 'white', 'color')),
  default_corner        text     not null default 'bottom-right'
                        check (default_corner in ('top-left', 'top-right', 'bottom-left', 'bottom-right')),
  default_fill          text     not null default 'charcoal'
                        check (default_fill in ('tomato', 'orange', 'charcoal', 'white')),
  updated_at            timestamptz not null default now()
);
insert into public.bravox_settings (id) values (1) on conflict (id) do nothing;

-- Publicações. "state" guarda a intenção do operador; o estado exibido
-- (rascunho, agendado, em exibição, pausado, encerrado) é derivado com as datas.
create table if not exists public.bravox_posts (
  id                uuid primary key default gen_random_uuid(),
  title             text not null check (char_length(btrim(title)) between 1 and 120),
  state             text not null default 'draft' check (state in ('draft', 'published', 'paused')),
  is_demo           boolean not null default false,
  position          integer not null default 0,
  seconds           integer not null default 10 check (seconds between 3 and 120),
  transition        text not null default 'fade' check (transition in ('cut', 'fade', 'slide-left', 'slide-right')),
  transition_ms     integer not null default 800 check (transition_ms between 0 and 2000),
  starts_at         timestamptz,
  ends_at           timestamptz,
  watermark         text not null default 'off' check (watermark in ('off', 'white', 'color')),
  watermark_corner  text not null default 'bottom-right'
                    check (watermark_corner in ('top-left', 'top-right', 'bottom-left', 'bottom-right')),
  watermark_width   numeric(4, 1) not null default 14 check (watermark_width between 6 and 30),
  watermark_opacity numeric(3, 2) not null default 0.90 check (watermark_opacity between 0.20 and 1),
  fill_color        text not null default 'charcoal' check (fill_color in ('tomato', 'orange', 'charcoal', 'white')),
  original_path     text not null,
  original_width    integer not null check (original_width > 0),
  original_height   integer not null check (original_height > 0),
  display_path      text,
  revision          integer not null default 1,
  created_by        uuid default auth.uid() references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint bravox_posts_window check (starts_at is null or ends_at is null or ends_at > starts_at),
  -- O exemplo nunca entra na programação pública.
  constraint bravox_posts_demo_draft check (not is_demo or state = 'draft'),
  -- Publicado ou pausado exige um JPG de exibição gerado.
  constraint bravox_posts_display check (state = 'draft' or display_path is not null)
);
create index if not exists bravox_posts_position_idx on public.bravox_posts (position);
create unique index if not exists bravox_posts_single_demo on public.bravox_posts (is_demo) where is_demo;

-- Controle da importação do exemplo (linha única).
-- pending  → ainda não importado (ou restauração solicitada)
-- imported → exemplo cadastrado
-- removed  → o operador removeu; só volta por ação explícita
create table if not exists public.bravox_demo_import (
  id         smallint primary key default 1 check (id = 1),
  status     text not null default 'pending' check (status in ('pending', 'imported', 'removed')),
  updated_at timestamptz not null default now()
);
insert into public.bravox_demo_import (id) values (1) on conflict (id) do nothing;

-- Fila de limpeza de arquivos substituídos, removidos ou órfãos.
create table if not exists public.bravox_storage_cleanup (
  id         bigint generated always as identity primary key,
  bucket     text not null check (bucket in ('bravox-originals', 'bravox-display')),
  path       text not null,
  not_before timestamptz not null default now(),
  attempts   integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  unique (bucket, path)
);

-- Revisão: incrementa a cada alteração de conteúdo. Mudar só a posição
-- (reordenação) não invalida quem está editando a publicação.
create or replace function public.bravox_posts_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'position' - 'revision' - 'updated_at')
     is distinct from (to_jsonb(old) - 'position' - 'revision' - 'updated_at') then
    new.revision   := old.revision + 1;
    new.updated_at := now();
  else
    new.revision   := old.revision;
  end if;
  return new;
end;
$$;

drop trigger if exists bravox_posts_touch on public.bravox_posts;
create trigger bravox_posts_touch
  before update on public.bravox_posts
  for each row execute function public.bravox_posts_touch();

-- Novas publicações entram no fim da fila.
create or replace function public.bravox_posts_position()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('bravox_posts_position'));
  select coalesce(max(p.position), 0) + 1 into new.position from public.bravox_posts p;
  new.revision := 1;
  return new;
end;
$$;

drop trigger if exists bravox_posts_position on public.bravox_posts;
create trigger bravox_posts_position
  before insert on public.bravox_posts
  for each row execute function public.bravox_posts_position();

-- Remover o exemplo marca a importação como "removed"; ele não volta sozinho.
create or replace function public.bravox_posts_demo_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_demo then
    update public.bravox_demo_import set status = 'removed', updated_at = now() where id = 1;
  end if;
  return old;
end;
$$;

drop trigger if exists bravox_posts_demo_removed on public.bravox_posts;
create trigger bravox_posts_demo_removed
  after delete on public.bravox_posts
  for each row execute function public.bravox_posts_demo_removed();
