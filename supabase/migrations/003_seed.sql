begin;
create table public.bravox_imports (name text primary key);
alter table public.bravox_imports enable row level security;
revoke all on public.bravox_imports from public,anon,authenticated;
grant select,insert on public.bravox_imports to authenticated;
create policy seed_admin on public.bravox_imports for all to authenticated
using (exists(select from public.bravox_admins where user_id=auth.uid()))
with check (exists(select from public.bravox_admins where user_id=auth.uid()));
create function public.bravox_sample_seen() returns trigger language plpgsql set search_path='' as $$
begin
 insert into public.bravox_imports values ('encarte') on conflict do nothing;
 return null;
end $$;
create trigger mark_import after insert on public.bravox_posts for each row
when (new.id='00000000-0000-4000-8000-000000000001') execute function public.bravox_sample_seen();
insert into public.bravox_imports select 'encarte' from public.bravox_posts where id='00000000-0000-4000-8000-000000000001';
commit;
