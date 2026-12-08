-- Mercearia Bravox — 2/4: permissões, RLS e buckets do Storage.

create or replace function public.bravox_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.bravox_admins a where a.user_id = auth.uid());
$$;

revoke all on function public.bravox_is_admin() from public, anon;
grant execute on function public.bravox_is_admin() to authenticated;

-- Nenhum acesso direto do papel anônimo às tabelas. A TV usa somente
-- a função public.bravox_tv_playlist(), definida na migration 3.
revoke all on public.bravox_admins          from anon;
revoke all on public.bravox_settings        from anon;
revoke all on public.bravox_posts           from anon;
revoke all on public.bravox_demo_import     from anon;
revoke all on public.bravox_storage_cleanup from anon;

revoke all on public.bravox_admins          from authenticated;
revoke all on public.bravox_settings        from authenticated;
revoke all on public.bravox_posts           from authenticated;
revoke all on public.bravox_demo_import     from authenticated;
revoke all on public.bravox_storage_cleanup from authenticated;

grant select                         on public.bravox_admins          to authenticated;
grant select, update                 on public.bravox_settings        to authenticated;
grant select, insert, update, delete on public.bravox_posts           to authenticated;
grant select, update                 on public.bravox_demo_import     to authenticated;
grant select, insert, update, delete on public.bravox_storage_cleanup to authenticated;

alter table public.bravox_admins          enable row level security;
alter table public.bravox_settings        enable row level security;
alter table public.bravox_posts           enable row level security;
alter table public.bravox_demo_import     enable row level security;
alter table public.bravox_storage_cleanup enable row level security;

-- Cada usuário só enxerga o próprio registro de administrador.
-- Inclusão e remoção de administradores: apenas pelo SQL Editor.
drop policy if exists "bravox_admins: ver o próprio" on public.bravox_admins;
create policy "bravox_admins: ver o próprio" on public.bravox_admins
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "bravox_settings: admins" on public.bravox_settings;
create policy "bravox_settings: admins" on public.bravox_settings
  for all to authenticated
  using ((select public.bravox_is_admin()))
  with check ((select public.bravox_is_admin()));

drop policy if exists "bravox_posts: admins" on public.bravox_posts;
create policy "bravox_posts: admins" on public.bravox_posts
  for all to authenticated
  using ((select public.bravox_is_admin()))
  with check ((select public.bravox_is_admin()));

drop policy if exists "bravox_demo_import: admins" on public.bravox_demo_import;
create policy "bravox_demo_import: admins" on public.bravox_demo_import
  for all to authenticated
  using ((select public.bravox_is_admin()))
  with check ((select public.bravox_is_admin()));

drop policy if exists "bravox_storage_cleanup: admins" on public.bravox_storage_cleanup;
create policy "bravox_storage_cleanup: admins" on public.bravox_storage_cleanup
  for all to authenticated
  using ((select public.bravox_is_admin()))
  with check ((select public.bravox_is_admin()));

-- Buckets:
--   bravox-originals → privado; originais enviados pelo operador.
--   bravox-display   → público; somente os JPGs 1366 × 768 gerados para a TV.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('bravox-originals', 'bravox-originals', false, 15728640, array['image/jpeg', 'image/png']),
  ('bravox-display',   'bravox-display',   true,  3145728,  array['image/jpeg'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Leitura pública do bucket de exibição acontece pela URL pública e não depende
-- de política. Listar, enviar, substituir e apagar exige administrador.
drop policy if exists "bravox storage: admins leem"     on storage.objects;
drop policy if exists "bravox storage: admins enviam"   on storage.objects;
drop policy if exists "bravox storage: admins alteram"  on storage.objects;
drop policy if exists "bravox storage: admins apagam"   on storage.objects;

create policy "bravox storage: admins leem" on storage.objects
  for select to authenticated
  using (bucket_id in ('bravox-originals', 'bravox-display') and (select public.bravox_is_admin()));

create policy "bravox storage: admins enviam" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('bravox-originals', 'bravox-display') and (select public.bravox_is_admin()));

create policy "bravox storage: admins alteram" on storage.objects
  for update to authenticated
  using (bucket_id in ('bravox-originals', 'bravox-display') and (select public.bravox_is_admin()))
  with check (bucket_id in ('bravox-originals', 'bravox-display') and (select public.bravox_is_admin()));

create policy "bravox storage: admins apagam" on storage.objects
  for delete to authenticated
  using (bucket_id in ('bravox-originals', 'bravox-display') and (select public.bravox_is_admin()));
