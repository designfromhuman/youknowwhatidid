-- ---------- Histórico de atividade (página "Activity" do dono) ----------
-- Rodar uma vez no SQL Editor. Registra automaticamente o que cada pessoa do time faz
-- (o dono passa a entrar com supabase/activity-owner.sql). Só o dono lê.

create table if not exists public.activity (
  id      bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  action  text not null,
  item_id text,
  detail  jsonb not null default '{}',
  at      timestamptz not null default now()
);
create index if not exists activity_at_idx   on public.activity (at desc);
create index if not exists activity_user_idx on public.activity (user_id, at desc);
alter table public.activity enable row level security;
drop policy if exists "activity read" on public.activity;
create policy "activity read" on public.activity for select using (public.is_owner());

-- É o dono? (pelo id do usuário)
create or replace function public.uid_is_owner(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members m join auth.users u on lower(u.email) = lower(m.email)
                 where u.id = uid and m.role = 'owner')
$$;

-- Grava um evento (ignora o dono). Só o banco chama; o site não pode forjar eventos.
create or replace function public.log_activity(uid uuid, act text, item text, det jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
begin
  if uid is null or act is null or public.uid_is_owner(uid) then return; end if;
  insert into public.activity (user_id, action, item_id, detail) values (uid, act, item, coalesce(det, '{}'));
end $$;
revoke execute on function public.log_activity(uuid, text, text, jsonb) from public, anon, authenticated;

-- Login (quando a pessoa entra pelo link do e-mail)
create or replace function public.on_auth_sign_in() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.last_sign_in_at is not null and new.last_sign_in_at is distinct from old.last_sign_in_at then
    perform public.log_activity(new.id, 'sign_in', null, '{}');
  end if;
  return new;
end $$;
drop trigger if exists on_auth_sign_in on auth.users;
create trigger on_auth_sign_in after update of last_sign_in_at on auth.users
  for each row execute function public.on_auth_sign_in();

-- Voltou ao site já logado (no máximo 1 registro a cada 30 min)
create or replace function public.log_visit() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_member() then return; end if;
  if exists (select 1 from public.activity where user_id = auth.uid() and action in ('visit','sign_in')
             and at > now() - interval '30 minutes') then return; end if;
  perform public.log_activity(auth.uid(), 'visit', null, '{}');
end $$;
grant execute on function public.log_visit() to authenticated;

-- Viu, votou, comentou, revisou
create or replace function public.track_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; act text; det jsonb := '{}'; who uuid;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  who := coalesce(auth.uid(), r.user_id);
  if tg_table_name = 'views' then act := 'view';
  elsif tg_table_name = 'votes' then
    if tg_op = 'DELETE' then act := 'unvote';
    else act := case when new.value > 0 then 'like' else 'dislike' end; end if;
  elsif tg_table_name = 'comments' then
    if tg_op = 'DELETE' then act := 'comment_delete'; det := jsonb_build_object('text', left(old.text, 300));
    elsif tg_op = 'INSERT' then act := 'comment'; det := jsonb_build_object('text', left(new.text, 300));
    else return null; end if;
  elsif tg_table_name = 'reviews' then
    if tg_op = 'DELETE' then act := 'review_remove';
    else act := 'review'; det := jsonb_build_object('status', new.status); end if;
  end if;
  perform public.log_activity(who, act, r.item_id, det);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['views','votes','comments','reviews'] loop
    execute format('drop trigger if exists track_activity on public.%I', t);
    execute format('create trigger track_activity after insert or update or delete on public.%I for each row execute function public.track_activity()', t);
  end loop;
end $$;

-- Status de cada pessoa do time (só o dono vê): já aceitou o convite? quando entrou? última atividade?
create or replace function public.team_status()
returns table (email text, user_id uuid, last_sign_in_at timestamptz, last_active timestamptz)
language sql stable security definer set search_path = public as $$
  select m.email, u.id, u.last_sign_in_at,
         (select max(a.at) from public.activity a where a.user_id = u.id)
  from public.members m left join auth.users u on lower(u.email) = lower(m.email)
  where public.is_owner()
$$;
grant execute on function public.team_status() to authenticated;

notify pgrst, 'reload schema';
