-- =====================================================================
-- Xadrez de Guerra · Cadernex Labs — banco do multiplayer (Supabase)
-- Tabelas com prefixo xg_ para conviver com outros apps no mesmo projeto.
-- Jogadores são identificados por auth.uid() (login anônimo do Supabase).
-- =====================================================================

-- PARTIDAS -------------------------------------------------------------
create table if not exists public.xg_games (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  code          text not null unique default upper(substr(md5(random()::text), 1, 6)), -- código para convidar
  white_player  uuid references auth.users(id) on delete set null,
  black_player  uuid references auth.users(id) on delete set null,
  white_nation  text not null default 'br' check (char_length(white_nation) between 2 and 4),
  black_nation  text not null default 'jp' check (char_length(black_nation) between 2 and 4),
  time_control  int  not null default 10 check (time_control in (0,3,5,10)),   -- minutos por jogador (0 = sem relógio)
  status        text not null default 'waiting' check (status in ('waiting','active','finished')),
  winner        text check (winner in ('w','b')),                              -- null = empate ou em andamento
  result        text check (char_length(result) <= 200)
);
create index if not exists xg_games_status_idx on public.xg_games (status, created_at desc);
create index if not exists xg_games_white_idx  on public.xg_games (white_player);
create index if not exists xg_games_black_idx  on public.xg_games (black_player);

-- LANCES ---------------------------------------------------------------
create table if not exists public.xg_moves (
  id          bigint generated always as identity primary key,
  game_id     uuid not null references public.xg_games(id) on delete cascade,
  ply         int  not null check (ply >= 1),                 -- 1 = primeiro lance das brancas
  side        text not null check (side in ('w','b')),
  from_sq     text not null check (from_sq ~ '^[a-h][1-8]$'),
  to_sq       text not null check (to_sq   ~ '^[a-h][1-8]$'),
  promotion   text check (promotion in ('q','r','b','n')),
  san         text not null check (char_length(san) <= 12),   -- notação (ex.: Cf3, exd5, O-O)
  clock_w_ms  int,
  clock_b_ms  int,
  created_at  timestamptz not null default now(),
  unique (game_id, ply)
);
create index if not exists xg_moves_game_idx on public.xg_moves (game_id, ply);

-- CHAT -----------------------------------------------------------------
create table if not exists public.xg_chat (
  id          bigint generated always as identity primary key,
  game_id     uuid not null references public.xg_games(id) on delete cascade,
  author      uuid references auth.users(id) on delete set null,
  side        text not null check (side in ('w','b','sys')),
  nation      text check (char_length(nation) between 2 and 4),
  body        text not null check (char_length(body) between 1 and 200),
  created_at  timestamptz not null default now()
);
create index if not exists xg_chat_game_idx on public.xg_chat (game_id, created_at);
create index if not exists xg_chat_author_idx on public.xg_chat (author);

-- updated_at automático
create or replace function public.xg_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists xg_games_touch on public.xg_games;
create trigger xg_games_touch before update on public.xg_games for each row execute function public.xg_touch();

-- helper: o usuário participa da partida?
create or replace function public.xg_is_player(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.xg_games x
                 where x.id = g and (select auth.uid()) in (x.white_player, x.black_player));
$$;
-- helper: qual lado o usuário joga na partida ('w', 'b' ou null)
create or replace function public.xg_side_of(g uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when x.white_player = (select auth.uid()) then 'w'
              when x.black_player = (select auth.uid()) then 'b' end
  from public.xg_games x where x.id = g;
$$;
revoke all on function public.xg_is_player(uuid) from public, anon;
revoke all on function public.xg_side_of(uuid)   from public, anon;
grant execute on function public.xg_is_player(uuid) to authenticated;
grant execute on function public.xg_side_of(uuid)   to authenticated;

-- SEGURANÇA (RLS) ------------------------------------------------------
alter table public.xg_games enable row level security;
alter table public.xg_moves enable row level security;
alter table public.xg_chat  enable row level security;

-- partidas: jogadores logados veem as partidas; cria sendo um dos lados; só participantes alteram.
-- Para entrar numa partida existente use a função xg_join(código).
drop policy if exists xg_games_select on public.xg_games;
create policy xg_games_select on public.xg_games for select to authenticated using (true);
drop policy if exists xg_games_insert on public.xg_games;
create policy xg_games_insert on public.xg_games for insert to authenticated
  with check ((select auth.uid()) in (white_player, black_player));
drop policy if exists xg_games_update on public.xg_games;
create policy xg_games_update on public.xg_games for update to authenticated
  using ((select auth.uid()) in (white_player, black_player))
  with check ((select auth.uid()) in (white_player, black_player));

-- entrar numa partida pelo código: ocupa só a vaga livre (não deixa tirar o outro jogador)
create or replace function public.xg_join(p_code text) returns public.xg_games
language plpgsql security definer set search_path = '' as $$
declare g public.xg_games; me uuid := auth.uid();
begin
  if me is null then raise exception 'login necessário'; end if;
  select * into g from public.xg_games where code = upper(p_code) for update;
  if not found then raise exception 'partida não encontrada'; end if;
  if me in (g.white_player, g.black_player) then return g; end if;
  if g.status <> 'waiting' then raise exception 'partida já começou'; end if;
  if g.white_player is null then update public.xg_games set white_player = me, status = 'active' where id = g.id returning * into g;
  elsif g.black_player is null then update public.xg_games set black_player = me, status = 'active' where id = g.id returning * into g;
  else raise exception 'partida cheia'; end if;
  return g;
end $$;
revoke all on function public.xg_join(text) from public, anon;
grant execute on function public.xg_join(text) to authenticated;

-- lances: só participantes leem; só quem joga aquele lado grava, e só em partida ativa
drop policy if exists xg_moves_select on public.xg_moves;
create policy xg_moves_select on public.xg_moves for select to authenticated
  using ((select public.xg_is_player(game_id)));
drop policy if exists xg_moves_insert on public.xg_moves;
create policy xg_moves_insert on public.xg_moves for insert to authenticated
  with check ((select public.xg_side_of(game_id)) = side
              and exists (select 1 from public.xg_games x where x.id = game_id and x.status = 'active'));

-- chat: só participantes leem e escrevem, sempre em nome do próprio lado
drop policy if exists xg_chat_select on public.xg_chat;
create policy xg_chat_select on public.xg_chat for select to authenticated
  using ((select public.xg_is_player(game_id)));
drop policy if exists xg_chat_insert on public.xg_chat;
create policy xg_chat_insert on public.xg_chat for insert to authenticated
  with check (author = (select auth.uid()) and (select public.xg_side_of(game_id)) = side);

-- TEMPO REAL: lances e chat chegam na hora para o adversário
do $$ begin
  begin alter publication supabase_realtime add table public.xg_games; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.xg_moves; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.xg_chat;  exception when duplicate_object then null; end;
end $$;
