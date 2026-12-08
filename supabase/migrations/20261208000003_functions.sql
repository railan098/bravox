-- Mercearia Bravox — 3/3: funções de programação, edição, fila, exemplo e limpeza.
-- Erros com SQLSTATE 'PTxyz' viram HTTP xyz no PostgREST.

-- ---------------------------------------------------------------------------
-- Programação pública da TV: somente campos necessários de ofertas publicadas
-- e vigentes. Inclui o horário do servidor como referência para o player.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_tv_playlist()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'now', now(),
    'items', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', p.id,
                 'path', p.display_path,
                 'seconds', p.seconds,
                 'transition', p.transition,
                 'transition_ms', p.transition_ms,
                 'ends_at', p.ends_at
               )
               order by p.position, p.created_at
             )
      from public.bravox_posts p
      where p.state = 'published'
        and not p.is_demo
        and p.display_path is not null
        and (p.starts_at is null or p.starts_at <= now())
        and (p.ends_at is null or p.ends_at > now())
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.bravox_tv_playlist() from public;
grant execute on function public.bravox_tv_playlist() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Contexto do admin em uma chamada: permissão, padrões, exemplo e relógio.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_admin_context()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_admin boolean := public.bravox_is_admin();
begin
  if not v_admin then
    return jsonb_build_object('is_admin', false, 'now', now());
  end if;
  return jsonb_build_object(
    'is_admin', true,
    'now', now(),
    'settings', (select to_jsonb(s) - 'id' from public.bravox_settings s where s.id = 1),
    'demo_status', (select d.status from public.bravox_demo_import d where d.id = 1)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Edição com detecção de concorrência. O chamador envia a revisão que leu;
-- se outro operador alterou antes, devolve 409 e nada é gravado.
-- Arquivos substituídos entram na fila de limpeza na mesma transação.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_update_post(p_id uuid, p_revision integer, p_patch jsonb)
returns public.bravox_posts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old     public.bravox_posts;
  v_new     public.bravox_posts;
  v_unknown text;
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;

  select k into v_unknown
  from jsonb_object_keys(p_patch) as k
  where k <> all (array[
    'title', 'state', 'seconds', 'transition', 'transition_ms', 'starts_at', 'ends_at',
    'watermark', 'watermark_corner', 'watermark_width', 'watermark_opacity', 'fill_color',
    'original_path', 'original_width', 'original_height', 'display_path'
  ])
  limit 1;
  if v_unknown is not null then
    raise exception 'Campo não permitido: %', v_unknown using errcode = 'PT422';
  end if;

  select * into v_old from public.bravox_posts where id = p_id for update;
  if not found then
    raise exception 'Publicação não encontrada. Ela pode ter sido removida.' using errcode = 'PT404';
  end if;
  if v_old.revision <> p_revision then
    raise exception 'Outra pessoa alterou esta publicação. Atualize a fila e refaça a edição.' using errcode = 'PT409';
  end if;
  if v_old.is_demo and coalesce(p_patch ->> 'state', 'draft') <> 'draft' then
    raise exception 'O exemplo fica fora da programação. Duplique-o para criar uma publicação.' using errcode = 'PT422';
  end if;

  update public.bravox_posts p set
    title             = case when p_patch ? 'title'             then btrim(p_patch ->> 'title')                     else p.title end,
    state             = case when p_patch ? 'state'             then p_patch ->> 'state'                            else p.state end,
    seconds           = case when p_patch ? 'seconds'           then (p_patch ->> 'seconds')::integer               else p.seconds end,
    transition        = case when p_patch ? 'transition'        then p_patch ->> 'transition'                       else p.transition end,
    transition_ms     = case when p_patch ? 'transition_ms'     then (p_patch ->> 'transition_ms')::integer         else p.transition_ms end,
    starts_at         = case when p_patch ? 'starts_at'         then (p_patch ->> 'starts_at')::timestamptz         else p.starts_at end,
    ends_at           = case when p_patch ? 'ends_at'           then (p_patch ->> 'ends_at')::timestamptz           else p.ends_at end,
    watermark         = case when p_patch ? 'watermark'         then p_patch ->> 'watermark'                        else p.watermark end,
    watermark_corner  = case when p_patch ? 'watermark_corner'  then p_patch ->> 'watermark_corner'                 else p.watermark_corner end,
    watermark_width   = case when p_patch ? 'watermark_width'   then (p_patch ->> 'watermark_width')::numeric       else p.watermark_width end,
    watermark_opacity = case when p_patch ? 'watermark_opacity' then (p_patch ->> 'watermark_opacity')::numeric     else p.watermark_opacity end,
    fill_color        = case when p_patch ? 'fill_color'        then p_patch ->> 'fill_color'                       else p.fill_color end,
    original_path     = case when p_patch ? 'original_path'     then p_patch ->> 'original_path'                    else p.original_path end,
    original_width    = case when p_patch ? 'original_width'    then (p_patch ->> 'original_width')::integer        else p.original_width end,
    original_height   = case when p_patch ? 'original_height'   then (p_patch ->> 'original_height')::integer       else p.original_height end,
    display_path      = case when p_patch ? 'display_path'      then p_patch ->> 'display_path'                     else p.display_path end
  where p.id = p_id
  returning * into v_new;

  if v_old.display_path is not null and v_old.display_path is distinct from v_new.display_path then
    insert into public.bravox_storage_cleanup (bucket, path)
    values ('bravox-display', v_old.display_path)
    on conflict (bucket, path) do update set not_before = now(), attempts = 0;
  end if;
  if v_old.original_path is distinct from v_new.original_path then
    insert into public.bravox_storage_cleanup (bucket, path)
    values ('bravox-originals', v_old.original_path)
    on conflict (bucket, path) do update set not_before = now(), attempts = 0;
  end if;

  return v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Exclusão confirmada pelo título exato.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_delete_post(p_id uuid, p_revision integer, p_confirm_title text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old public.bravox_posts;
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;
  select * into v_old from public.bravox_posts where id = p_id for update;
  if not found then
    raise exception 'Publicação não encontrada. Ela pode ter sido removida.' using errcode = 'PT404';
  end if;
  if v_old.revision <> p_revision then
    raise exception 'Outra pessoa alterou esta publicação. Atualize a fila antes de remover.' using errcode = 'PT409';
  end if;
  if btrim(coalesce(p_confirm_title, '')) <> btrim(v_old.title) then
    raise exception 'Digite o título exatamente como aparece para confirmar a remoção.' using errcode = 'PT422';
  end if;

  delete from public.bravox_posts where id = p_id;

  insert into public.bravox_storage_cleanup (bucket, path)
  values ('bravox-originals', v_old.original_path)
  on conflict (bucket, path) do update set not_before = now(), attempts = 0;
  if v_old.display_path is not null then
    insert into public.bravox_storage_cleanup (bucket, path)
    values ('bravox-display', v_old.display_path)
    on conflict (bucket, path) do update set not_before = now(), attempts = 0;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Duplicar como rascunho. O original é compartilhado; a limpeza só apaga um
-- arquivo quando nenhuma publicação o referencia.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_duplicate_post(p_id uuid)
returns public.bravox_posts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_src public.bravox_posts;
  v_new public.bravox_posts;
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;
  select * into v_src from public.bravox_posts where id = p_id;
  if not found then
    raise exception 'Publicação não encontrada. Ela pode ter sido removida.' using errcode = 'PT404';
  end if;

  insert into public.bravox_posts (
    title, state, is_demo, seconds, transition, transition_ms, starts_at, ends_at,
    watermark, watermark_corner, watermark_width, watermark_opacity, fill_color,
    original_path, original_width, original_height, display_path
  ) values (
    left(regexp_replace(v_src.title, ' — exemplo$', '') || ' (cópia)', 120),
    'draft', false, v_src.seconds, v_src.transition, v_src.transition_ms, v_src.starts_at, v_src.ends_at,
    v_src.watermark, v_src.watermark_corner, v_src.watermark_width, v_src.watermark_opacity, v_src.fill_color,
    v_src.original_path, v_src.original_width, v_src.original_height, null
  )
  returning * into v_new;
  return v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reordenação atômica da fila (o exemplo fica fora da fila).
-- p_ids deve conter exatamente todas as publicações atuais da fila.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_reorder_posts(p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expected integer;
  v_matched  integer;
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;
  perform pg_advisory_xact_lock(hashtext('bravox_posts_position'));
  perform 1 from public.bravox_posts where not is_demo for update;

  select count(*) into v_expected from public.bravox_posts where not is_demo;
  select count(distinct p.id) into v_matched
  from public.bravox_posts p
  where not p.is_demo and p.id = any (p_ids);

  if v_expected <> v_matched or coalesce(array_length(p_ids, 1), 0) <> v_expected then
    raise exception 'A fila mudou enquanto você reordenava. Ela foi atualizada; repita o movimento.' using errcode = 'PT409';
  end if;

  update public.bravox_posts p
  set position = o.ord
  from unnest(p_ids) with ordinality as o (id, ord)
  where p.id = o.id and p.position <> o.ord;
end;
$$;

-- ---------------------------------------------------------------------------
-- Exemplo "Fim de semana de ofertas". Idempotente mesmo com dois
-- administradores entrando ao mesmo tempo: a linha de controle é travada,
-- o id da publicação é fixo e o envio do arquivo usa caminho fixo.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_demo_finish(p_path text, p_width integer, p_height integer)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;
  select status into v_status from public.bravox_demo_import where id = 1 for update;
  if v_status <> 'pending' then
    return v_status;
  end if;

  insert into public.bravox_posts (
    id, title, state, is_demo, seconds, transition, transition_ms, watermark, fill_color,
    original_path, original_width, original_height
  ) values (
    '00000000-0000-4000-8000-00000000b0a0', 'Fim de semana de ofertas — exemplo', 'draft', true,
    12, 'fade', 800, 'off', 'charcoal', p_path, p_width, p_height
  )
  on conflict (id) do nothing;

  update public.bravox_demo_import set status = 'imported', updated_at = now() where id = 1;
  return 'imported';
end;
$$;

create or replace function public.bravox_demo_restore()
returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;
  perform 1 from public.bravox_demo_import where id = 1 for update;
  if exists (select 1 from public.bravox_posts where is_demo) then
    update public.bravox_demo_import set status = 'imported', updated_at = now() where id = 1;
    return 'imported';
  end if;
  update public.bravox_demo_import set status = 'pending', updated_at = now() where id = 1;
  return 'pending';
end;
$$;

-- ---------------------------------------------------------------------------
-- Limpeza do Storage.
-- Antes de cada envio o Worker reserva o caminho aqui com atraso de 30 min.
-- Se a gravação no banco confirmar, o arquivo passa a ser referenciado e a
-- reserva é descartada; se falhar ou o Worker cair, o órfão é apagado depois.
-- ---------------------------------------------------------------------------
create or replace function public.bravox_reserve_upload(p_bucket text, p_path text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;
  insert into public.bravox_storage_cleanup (bucket, path, not_before)
  values (p_bucket, p_path, now() + interval '30 minutes')
  on conflict (bucket, path) do nothing;
end;
$$;

create or replace function public.bravox_cleanup_claim(p_limit integer default 10)
returns setof public.bravox_storage_cleanup
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;

  -- Arquivos ainda referenciados não são apagados.
  delete from public.bravox_storage_cleanup c
  where exists (
    select 1 from public.bravox_posts p
    where (c.bucket = 'bravox-originals' and p.original_path = c.path)
       or (c.bucket = 'bravox-display'   and p.display_path  = c.path)
  );

  return query
  update public.bravox_storage_cleanup c
  set attempts   = c.attempts + 1,
      not_before = now() + make_interval(mins => least(60, power(2, c.attempts)::integer))
  where c.id in (
    select x.id from public.bravox_storage_cleanup x
    where x.not_before <= now() and x.attempts < 8
    order by x.id
    limit greatest(1, least(p_limit, 50))
    for update skip locked
  )
  returning c.*;
end;
$$;

create or replace function public.bravox_cleanup_done(p_ids bigint[], p_error text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not public.bravox_is_admin() then
    raise exception 'Sua conta não tem permissão administrativa.' using errcode = 'PT403';
  end if;
  if p_error is null then
    delete from public.bravox_storage_cleanup where id = any (p_ids);
  else
    update public.bravox_storage_cleanup set last_error = left(p_error, 500) where id = any (p_ids);
  end if;
end;
$$;

-- Execução: somente usuários autenticados (as funções conferem o administrador).
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.bravox_admin_context()',
    'public.bravox_update_post(uuid, integer, jsonb)',
    'public.bravox_delete_post(uuid, integer, text)',
    'public.bravox_duplicate_post(uuid)',
    'public.bravox_reorder_posts(uuid[])',
    'public.bravox_demo_finish(text, integer, integer)',
    'public.bravox_demo_restore()',
    'public.bravox_reserve_upload(text, text)',
    'public.bravox_cleanup_claim(integer)',
    'public.bravox_cleanup_done(bigint[], text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
