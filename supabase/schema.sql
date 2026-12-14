-- =====================================================================
--  youknowwhatidid.com — banco de dados (Supabase)
--  Cole este arquivo inteiro em: Supabase > SQL Editor > New query > Run
--  ANTES de rodar: troque SEU_EMAIL@exemplo.com (linha ~30) pelo seu e-mail.
-- =====================================================================

-- ---------- Membros / convites ----------
-- Só quem está nesta lista consegue ver o painel. Você adiciona pessoas
-- pela tela "Team" do próprio site.
create table if not exists public.members (
  email      text primary key,
  role       text not null default 'member' check (role in ('owner','member')),
  invited_at timestamptz not null default now()
);

create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email','')) $$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where lower(email) = public.my_email())
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where lower(email) = public.my_email() and role = 'owner')
$$;

insert into public.members (email, role) values ('SEU_EMAIL@exemplo.com', 'owner')
  on conflict (email) do update set role = 'owner';

-- ---------- Perfis (nome de cada pessoa) ----------
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text,
  name       text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, lower(new.email))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Trabalhos ----------
create table if not exists public.items (
  id         text primary key default gen_random_uuid()::text,
  title      text not null,
  front      text not null,
  status     text not null default 'doing' check (status in ('doing','review','reviewed','done','blocked','todo')),
  note       text default '',
  figma      text default '',
  notion     text default '',
  images     jsonb not null default '[]',   -- lista de caminhos no Storage, na ordem
  screens    jsonb not null default '{}',   -- { caminho: {name, desc, figma} }
  pins       jsonb not null default '[]',   -- ids de comentários fixados
  featured   boolean not null default false,
  published  timestamptz not null default now(),
  updated    timestamptz not null default now()
);

-- ---------- Interações ----------
create table if not exists public.votes (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null references public.items(id) on delete cascade,
  value   smallint not null check (value in (-1, 1)),
  primary key (user_id, item_id)
);

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  item_id    text not null references public.items(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  text       text not null check (char_length(text) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.views (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null references public.items(id) on delete cascade,
  at      timestamptz not null default now(),
  primary key (user_id, item_id)
);

create table if not exists public.reviews (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null references public.items(id) on delete cascade,
  status  text not null check (status in ('approved','changes','rejected')),
  at      timestamptz not null default now(),
  primary key (user_id, item_id)
);

-- ---------- Regras de acesso (RLS) ----------
alter table public.members  enable row level security;
alter table public.profiles enable row level security;
alter table public.items    enable row level security;
alter table public.votes    enable row level security;
alter table public.comments enable row level security;
alter table public.views    enable row level security;
alter table public.reviews  enable row level security;

-- membros: todos do time veem a lista; só o dono convida/remove
drop policy if exists "members read"  on public.members;
drop policy if exists "members write" on public.members;
create policy "members read"  on public.members for select using (public.is_member());
create policy "members write" on public.members for all    using (public.is_owner()) with check (public.is_owner());

-- perfis: o time vê os nomes; cada um edita o próprio
drop policy if exists "profiles read"   on public.profiles;
drop policy if exists "profiles update" on public.profiles;
create policy "profiles read"   on public.profiles for select using (public.is_member() or id = auth.uid());
create policy "profiles update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- trabalhos: o time vê; só o dono cria/edita/apaga
drop policy if exists "items read"  on public.items;
drop policy if exists "items write" on public.items;
create policy "items read"  on public.items for select using (public.is_member());
create policy "items write" on public.items for all    using (public.is_owner()) with check (public.is_owner());

-- votos, visualizações e revisões: o time vê; cada um mexe só nos seus
do $$ declare t text; begin
  foreach t in array array['votes','views','reviews'] loop
    execute format('drop policy if exists "%1$s read" on public.%1$s', t);
    execute format('drop policy if exists "%1$s own" on public.%1$s', t);
    execute format('create policy "%1$s read" on public.%1$s for select using (public.is_member())', t);
    execute format('create policy "%1$s own" on public.%1$s for all using (user_id = auth.uid() and public.is_member()) with check (user_id = auth.uid() and public.is_member())', t);
  end loop;
end $$;

-- comentários: o time vê e comenta; cada um apaga o seu, o dono apaga qualquer um
drop policy if exists "comments read"   on public.comments;
drop policy if exists "comments insert" on public.comments;
drop policy if exists "comments delete" on public.comments;
create policy "comments read"   on public.comments for select using (public.is_member());
create policy "comments insert" on public.comments for insert with check (user_id = auth.uid() and public.is_member());
create policy "comments delete" on public.comments for delete using (user_id = auth.uid() or public.is_owner());

-- ---------- Imagens (Storage privado) ----------
insert into storage.buckets (id, name, public) values ('screens', 'screens', false)
  on conflict (id) do nothing;

drop policy if exists "screens read"   on storage.objects;
drop policy if exists "screens write"  on storage.objects;
drop policy if exists "screens delete" on storage.objects;
create policy "screens read"   on storage.objects for select using (bucket_id = 'screens' and public.is_member());
create policy "screens write"  on storage.objects for insert with check (bucket_id = 'screens' and public.is_owner());
create policy "screens delete" on storage.objects for delete using (bucket_id = 'screens' and public.is_owner());

-- ---------- Tempo real ----------
do $$ declare t text; begin
  foreach t in array array['items','votes','comments','views','reviews','members','profiles'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------- Projetos que já estavam no painel ----------
insert into public.items (id, title, front, status, note, figma, notion, published, updated) values
 ('agent-profile','Agent Profile page','Agent Profile','doing','Several versions done in Figma','https://www.figma.com/design/KpiqUdlpMPdQ7uFtPEU6vS/-LAB--HAR-UI-Design','https://app.notion.com/p/42ae178e47d381798027f304362a2949','2026-12-11 12:00-03','2026-12-13 11:03-03'),
 ('claim-your-home','Claim Your Home','Claim Your Home','review','Started Nov 2026','https://www.figma.com/design/KpiqUdlpMPdQ7uFtPEU6vS/-LAB--HAR-UI-Design','','2026-12-04 12:00-03','2026-12-04 12:00-03'),
 ('design-system','Organize DESIGN SYSTEM page','Design System','todo','Components exist but the page is still messy','https://www.figma.com/design/KpiqUdlpMPdQ7uFtPEU6vS/-LAB--HAR-UI-Design','','2026-11-20 12:00-03','2026-11-20 12:00-03'),
 ('home-page','Home Page variations','Home Page','doing','Changes by who is looking (visitor, consumer, agent)','https://www.figma.com/design/KpiqUdlpMPdQ7uFtPEU6vS/-LAB--HAR-UI-Design','https://app.notion.com/p/42be178e47d3815f80e1d1c1a902f22c','2026-12-09 12:00-03','2026-12-09 12:00-03'),
 ('page-variations-doc','Page Variations documentation','Documentation','doing','Simple list of screens per page and what each viewer sees','','https://app.notion.com/p/42ae178e47d3811694c4ff0b262ed27e','2026-12-11 12:00-03','2026-12-11 12:00-03'),
 ('primary-pages','Primary Pages variations (e.g. Just Listed Homes in Texas)','Primary Pages','doing','Just Listed: V1, V2, V4 and V5','https://www.figma.com/design/KpiqUdlpMPdQ7uFtPEU6vS/-LAB--HAR-UI-Design','','2026-12-11 12:00-03','2026-12-11 12:00-03'),
 ('side-panels','Popups → left side panels (Sign-up, Sign-in, Claim flow, My Claimed Homes)','Sign-up & auth','doing','Same pattern as the Dream Home feed Preferences panel','https://www.figma.com/design/KpiqUdlpMPdQ7uFtPEU6vS/-LAB--HAR-UI-Design','','2026-12-06 12:00-03','2026-12-06 12:00-03'),
 ('sign-up','Sign-up page','Sign-up & auth','doing','Versions v1, v2, v3A and v3B with the side panel','https://www.figma.com/design/KpiqUdlpMPdQ7uFtPEU6vS/-LAB--HAR-UI-Design','','2026-12-08 12:00-03','2026-12-08 12:00-03')
on conflict (id) do nothing;

-- ---------- Função usada pelo "mantém ativo" do GitHub ----------
create or replace function public.ping() returns text language sql stable as $$ select 'ok' $$;
grant execute on function public.ping() to anon;

-- ---------- Ordem manual dos cards (botão "Reorder" do dono) ----------
-- Rodar uma vez no SQL Editor. Cards sem ordem definida aparecem primeiro, do mais recente ao mais antigo.
alter table public.items add column if not exists pos double precision;

-- ---------- Status "Reviewed" ----------
-- Rodar uma vez no SQL Editor (libera o novo status nos trabalhos já existentes).
alter table public.items drop constraint if exists items_status_check;
alter table public.items add constraint items_status_check check (status in ('doing','review','reviewed','done','blocked','todo'));

-- ---------- Configurações do painel (ex.: ordem das frentes no menu lateral) ----------
-- Rodar uma vez no SQL Editor. Todos do time leem; só o dono altera.
create table if not exists public.settings (
  key        text primary key,
  value      jsonb not null default 'null',
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
drop policy if exists "settings read" on public.settings;
create policy "settings read" on public.settings for select using (public.is_member());
drop policy if exists "settings write" on public.settings;
create policy "settings write" on public.settings for all using (public.is_owner()) with check (public.is_owner());
do $$ begin
  alter publication supabase_realtime add table public.settings;
exception when duplicate_object then null;
end $$;

-- ---------- Troca de e-mail com código (função change-email) ----------
-- Rodar uma vez no SQL Editor. Só a função (service role) mexe nesta tabela; sem políticas = ninguém mais acessa.
create table if not exists public.email_changes (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  new_email  text not null,
  code_hash  text not null,
  expires_at timestamptz not null,
  tries      int not null default 0
);
alter table public.email_changes enable row level security;

-- ---------- Histórico de atividade ----------
-- Ver supabase/activity.sql (rodar uma vez no SQL Editor).
-- Incluir as ações do dono: supabase/activity-owner.sql
