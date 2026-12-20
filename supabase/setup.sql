-- Central de Jogos: cria as tabelas e a pasta de saves no Supabase.
-- Como usar: Supabase > SQL Editor > New query > cole TUDO isto > Run.
-- Pode rodar de novo sem problema.

-- 1) Jogos da sua conta (nome, executável e pastas de save)
create table if not exists public.games (
  id         uuid primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  exe        text,
  save_dirs  jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2) Versões de save enviadas (o arquivo em si fica no Storage)
create table if not exists public.saves (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_id      uuid not null references public.games(id) on delete cascade,
  device_name  text,
  size_bytes   bigint not null,
  content_hash text not null,
  storage_path text not null,
  created_at   timestamptz not null default now()
);
create index if not exists saves_game_created_idx on public.saves (game_id, created_at desc);

-- 3) Cada pessoa só enxerga e altera o que é dela
alter table public.games enable row level security;
alter table public.saves enable row level security;

-- Libera as tabelas só para quem está logado (as regras abaixo limitam às linhas da própria pessoa).
-- Projetos novos do Supabase podem não liberar tabelas novas automaticamente, então fazemos isso aqui.
-- (Tira também permissões extras que o Supabase dá por padrão, como esvaziar a tabela, que ignoram as regras.)
revoke all on public.games, public.saves from anon, authenticated;
grant select, insert, update, delete on public.games, public.saves to authenticated;

drop policy if exists "games_dono" on public.games;
create policy "games_dono" on public.games for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "saves_dono" on public.saves;
create policy "saves_dono" on public.saves for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.games g where g.id = game_id and g.user_id = (select auth.uid()))
  );

-- 4) Pasta privada "saves" (limite de 50 MB por arquivo, o máximo do plano grátis)
insert into storage.buckets (id, name, public, file_size_limit)
values ('saves', 'saves', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "saves_ler" on storage.objects;
create policy "saves_ler" on storage.objects for select to authenticated
  using (bucket_id = 'saves' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "saves_enviar" on storage.objects;
create policy "saves_enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'saves' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "saves_apagar" on storage.objects;
create policy "saves_apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'saves' and (storage.foldername(name))[1] = (select auth.uid())::text);
