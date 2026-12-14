-- ---------- Histórico: incluir as ações do dono ----------
-- Rodar uma vez no SQL Editor, depois de supabase/activity.sql.
-- Passa a registrar também o que o dono faz: comentários, votos, revisões, trabalhos vistos,
-- trabalhos criados/editados/apagados, mudança de status, destaque, convites e remoções do time.

-- Agora registra todo mundo, inclusive o dono.
create or replace function public.log_activity(uid uuid, act text, item text, det jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
begin
  if uid is null or act is null then return; end if;
  insert into public.activity (user_id, action, item_id, detail) values (uid, act, item, coalesce(det, '{}'));
end $$;
revoke execute on function public.log_activity(uuid, text, text, jsonb) from public, anon, authenticated;

-- O dono não grava na tabela "views" (para não contar como visto pelo time); registra aqui.
create or replace function public.log_view(item text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_owner() then return; end if;
  if exists (select 1 from public.activity where user_id = auth.uid() and action = 'view' and item_id = item
             and at > now() - interval '10 minutes') then return; end if;
  perform public.log_activity(auth.uid(), 'view', item, '{}');
end $$;
grant execute on function public.log_view(text) to authenticated;

-- Trabalhos: criar, editar, apagar, mudar status, destacar (reordenar não entra)
create or replace function public.track_items() returns trigger
language plpgsql security definer set search_path = public as $$
declare who uuid := auth.uid();
begin
  if who is null then return null; end if;
  if tg_op = 'INSERT' then
    perform public.log_activity(who, 'work_add', new.id, jsonb_build_object('title', new.title));
  elsif tg_op = 'DELETE' then
    perform public.log_activity(who, 'work_delete', old.id, jsonb_build_object('title', old.title));
  else
    if new.status is distinct from old.status then
      perform public.log_activity(who, 'status', new.id, jsonb_build_object('status', new.status));
    end if;
    if new.featured is distinct from old.featured then
      perform public.log_activity(who, case when new.featured then 'feature' else 'unfeature' end, new.id, '{}');
    end if;
    if (new.title, new.front, new.note, new.figma, new.notion, new.images, new.screens, new.published)
       is distinct from (old.title, old.front, old.note, old.figma, old.notion, old.images, old.screens, old.published) then
      perform public.log_activity(who, 'work_edit', new.id, '{}');
    end if;
  end if;
  return null;
end $$;
drop trigger if exists track_items on public.items;
create trigger track_items after insert or update or delete on public.items
  for each row execute function public.track_items();

-- Time: convidar e remover
create or replace function public.track_members() returns trigger
language plpgsql security definer set search_path = public as $$
declare who uuid := auth.uid();
begin
  if who is null then return null; end if;
  if tg_op = 'INSERT' then perform public.log_activity(who, 'invite', null, jsonb_build_object('email', new.email));
  elsif tg_op = 'DELETE' then perform public.log_activity(who, 'remove_member', null, jsonb_build_object('email', old.email));
  end if;
  return null;
end $$;
drop trigger if exists track_members on public.members;
create trigger track_members after insert or delete on public.members
  for each row execute function public.track_members();

notify pgrst, 'reload schema';
