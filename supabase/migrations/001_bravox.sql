-- Aplicar uma vez em um projeto Supabase novo, pelo SQL Editor.
begin;
create table public.bravox_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.bravox_admins enable row level security;
revoke all on public.bravox_admins from public, anon, authenticated;
grant select on public.bravox_admins to authenticated;
create policy ler_proprio_acesso on public.bravox_admins for select to authenticated
using (user_id = (select auth.uid()));

create table public.bravox_posts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 160),
  original_path text not null,
  rendered_path text,
  status text not null default 'draft' check(status in ('draft','live','paused')),
  starts_at timestamptz,
  ends_at timestamptz,
  position integer not null default 0,
  seconds integer not null default 10 check(seconds between 3 and 120),
  transition text not null default 'fade' check(transition in ('cut','fade','left','right')),
  transition_ms integer not null default 450 check(transition_ms between 0 and 1500),
  watermark text not null default 'white' check(watermark in ('off','white','color')),
  corner text not null default 'bottom-right' check(corner in ('top-left','top-right','bottom-left','bottom-right')),
  opacity numeric not null default .75 check(opacity between .1 and 1),
  width_pct integer not null default 14 check(width_pct between 5 and 30),
  revision bigint not null default 1,
  check(ends_at is null or starts_at is null or ends_at > starts_at),
  check(status <> 'live' or nullif(trim(rendered_path),'') is not null)
);
create function public.bravox_bump_revision() returns trigger language plpgsql
set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  return new;
end $$;
create trigger bump_revision before update on public.bravox_posts
for each row execute function public.bravox_bump_revision();
alter table public.bravox_posts enable row level security;
revoke all on public.bravox_posts from public, anon, authenticated;
grant select, insert, update, delete on public.bravox_posts to authenticated;
create policy gerenciar on public.bravox_posts for all to authenticated
using (exists(select 1 from public.bravox_admins where user_id = (select auth.uid())))
with check (exists(select 1 from public.bravox_admins where user_id = (select auth.uid())));

-- RPC pública com projeção fixa. Não divulga caminhos dos originais.
create function public.bravox_playlist()
returns table(id uuid, rendered_path text, seconds integer, transition text,
transition_ms integer, ends_at timestamptz, revision bigint)
language sql stable security definer set search_path = '' as $$
  select p.id,p.rendered_path,p.seconds,p.transition,p.transition_ms,p.ends_at,p.revision
  from public.bravox_posts p
  where p.status='live' and (p.starts_at is null or p.starts_at <= now())
  and (p.ends_at is null or now() < p.ends_at)
  order by p.position,p.id
$$;
revoke all on function public.bravox_playlist() from public;
grant execute on function public.bravox_playlist() to anon,authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
('bravox-originals','bravox-originals',false,10485760,array['image/jpeg','image/png']),
('bravox-tv','bravox-tv',true,2097152,array['image/jpeg']);
create policy bravox_midia_admin on storage.objects for all to authenticated
using (bucket_id in ('bravox-originals','bravox-tv') and exists
(select 1 from public.bravox_admins where user_id=(select auth.uid())))
with check (bucket_id in ('bravox-originals','bravox-tv') and exists
(select 1 from public.bravox_admins where user_id=(select auth.uid())));
commit;
-- Depois de criar o operador em Authentication > Users, rode separadamente:
-- insert into public.bravox_admins(user_id) values ('UUID-REAL-DO-USUARIO');
