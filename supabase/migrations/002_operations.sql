begin;
-- Identificador reservado ao encarte de demonstração.
alter table public.bravox_posts add constraint demo_sempre_rascunho
check(id <> '00000000-0000-4000-8000-000000000001' or status='draft');
create function public.bravox_reorder(ids uuid[], revisions bigint[]) returns void
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.bravox_admins where user_id=auth.uid()) then raise insufficient_privilege; end if;
 lock table public.bravox_posts in share row exclusive mode;
 if cardinality(ids) is distinct from (select count(*) from public.bravox_posts)
 or cardinality(revisions) is distinct from cardinality(ids)
 or cardinality(ids) <> (select count(distinct id) from unnest(ids) id)
 or exists(select from unnest(ids,revisions) x(id,rev) left join public.bravox_posts p using(id) where p.revision is distinct from x.rev or p.id is null)
 then raise exception 'Fila alterada. Atualize e tente novamente.' using errcode='40001'; end if;
 update public.bravox_posts p set position=x.n from unnest(ids) with ordinality x(id,n)
 where p.id=x.id and p.position<>x.n;
end $$;
revoke all on function public.bravox_reorder(uuid[],bigint[]) from public;
grant execute on function public.bravox_reorder(uuid[],bigint[]) to authenticated;
create table public.bravox_cleanup(bucket text not null,path text not null, primary key(bucket,path));
alter table public.bravox_cleanup enable row level security;
revoke all on public.bravox_cleanup from public,anon,authenticated;
grant select,insert,delete on public.bravox_cleanup to authenticated;
create policy limpar on public.bravox_cleanup for all to authenticated using
(exists(select from public.bravox_admins where user_id=auth.uid())) with check
(exists(select from public.bravox_admins where user_id=auth.uid()));
create function public.bravox_retire() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' or new.original_path is distinct from old.original_path then
 insert into public.bravox_cleanup values ('bravox-originals',old.original_path) on conflict do nothing; end if;
 if old.rendered_path is not null and (tg_op='DELETE' or new.rendered_path is distinct from old.rendered_path) then
 insert into public.bravox_cleanup values ('bravox-tv',old.rendered_path) on conflict do nothing; end if;
 return null;
end $$;
create trigger retire_objects after update or delete on public.bravox_posts for each row execute function public.bravox_retire();
commit;
