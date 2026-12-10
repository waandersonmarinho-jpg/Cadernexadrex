-- =====================================================================
-- Xadrez de Guerra · Campeonatos com inscrição paga por Pix (Woovi)
-- Cria só tabelas/funções com prefixo xg_. Os campeonatos são cadastrados
-- por você no painel do Supabase (Table Editor → xg_tournaments).
-- As inscrições só são gravadas pela Edge Function xg-campeonato (chave de serviço).
-- =====================================================================

create table if not exists public.xg_tournaments (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  name            text not null check (char_length(name) between 3 and 80),
  description     text check (char_length(description) <= 600),
  prize           text check (char_length(prize) <= 300),             -- texto extra (opcional)
  prize_pct       int  not null default 50 check (prize_pct between 0 and 100), -- % do pote para o campeão (resto = app)
  entry_fee_cents int  not null check (entry_fee_cents >= 100),          -- valor da inscrição em centavos (mín. R$ 1,00)
  max_players     int  not null default 16 check (max_players between 2 and 1024),
  time_control    int  not null default 10 check (time_control in (3,5,10)),
  starts_at       timestamptz,
  status          text not null default 'open' check (status in ('open','closed','running','finished','cancelled')),
  -- premiação (preenchido ao encerrar)
  winner_entry_id uuid,
  pot_cents       int,
  prize_cents     int,
  app_cents       int,
  payout_status   text check (payout_status in ('requested','approved','failed')),
  payout_correlation text
);
create index if not exists xg_tournaments_status_idx on public.xg_tournaments (status, starts_at);

create table if not exists public.xg_tournament_entries (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  tournament_id   uuid not null references public.xg_tournaments(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  player_name     text not null check (char_length(player_name) between 2 and 30),
  nation          text check (char_length(nation) between 2 and 4),
  pix_key         text check (char_length(pix_key) between 5 and 77), -- chave Pix para receber o prêmio (privada)
  status          text not null default 'pending' check (status in ('pending','paid','expired','refunded')),
  amount_cents    int  not null,
  correlation_id  text not null unique,
  br_code         text,
  qr_image        text,
  payment_link    text,
  expires_at      timestamptz,
  paid_at         timestamptz,
  unique (tournament_id, user_id)
);
create index if not exists xg_entries_tournament_idx on public.xg_tournament_entries (tournament_id, status);
create index if not exists xg_entries_user_idx on public.xg_tournament_entries (user_id);

alter table public.xg_tournaments enable row level security;
alter table public.xg_tournament_entries enable row level security;

-- campeonatos: qualquer visitante vê a lista (não cancelados); só o painel/admin cria e edita
drop policy if exists xg_tournaments_select on public.xg_tournaments;
create policy xg_tournaments_select on public.xg_tournaments for select to anon, authenticated
  using (status <> 'cancelled');

-- inscrições: cada jogador vê só a própria; gravação apenas pela Edge Function (service role)
drop policy if exists xg_entries_select_own on public.xg_tournament_entries;
create policy xg_entries_select_own on public.xg_tournament_entries for select to authenticated
  using (user_id = (select auth.uid()));

-- lista pública de inscritos confirmados (só nome e nação) e vagas ocupadas
create or replace function public.xg_tournament_players(p_tournament uuid)
returns table (player_name text, nation text, paid_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.player_name, e.nation, e.paid_at from public.xg_tournament_entries e
  where e.tournament_id = p_tournament and e.status = 'paid' order by e.paid_at;
$$;
create or replace function public.xg_tournament_spots(p_tournament uuid)
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.xg_tournament_entries e
  where e.tournament_id = p_tournament
    and (e.status = 'paid' or (e.status = 'pending' and e.expires_at > now()));
$$;
revoke all on function public.xg_tournament_players(uuid) from public;
revoke all on function public.xg_tournament_spots(uuid) from public;
grant execute on function public.xg_tournament_players(uuid) to anon, authenticated;
grant execute on function public.xg_tournament_spots(uuid) to anon, authenticated;

-- pote atual: soma das inscrições pagas; prêmio = prize_pct% do pote; app fica com o resto
create or replace function public.xg_tournament_pool(p_tournament uuid)
returns table (paid_players int, pot_cents int, prize_cents int, app_cents int)
language sql stable security definer set search_path = '' as $$
  with p as (
    select count(*)::int n, coalesce(sum(e.amount_cents),0)::int pot
    from public.xg_tournament_entries e where e.tournament_id = p_tournament and e.status = 'paid'
  ), t as (select prize_pct from public.xg_tournaments where id = p_tournament)
  select p.n, p.pot, (p.pot * t.prize_pct / 100)::int, (p.pot - p.pot * t.prize_pct / 100)::int from p, t;
$$;
revoke all on function public.xg_tournament_pool(uuid) from public;
grant execute on function public.xg_tournament_pool(uuid) to anon, authenticated;

-- tempo real: a lista de campeonatos atualiza sozinha
do $$ begin
  begin alter publication supabase_realtime add table public.xg_tournaments; exception when duplicate_object then null; end;
end $$;

-- Pagamento do prêmio: a Edge Function xg-campeonato (ação "premiar", protegida pela chave XG_ADMIN_KEY)
-- calcula prize_pct% do pote e cria o Pix para a chave do campeão na Woovi.
-- O Pix só sai depois que você aprovar o pagamento no painel da Woovi.
-- Exemplo para cadastrar um campeonato (rode no SQL Editor ajustando os valores):
-- insert into public.xg_tournaments (name, description, entry_fee_cents, max_players, time_control, starts_at)
-- values ('Copa Cadernex de Xadrez de Guerra', 'Eliminatória online, partidas de 10 minutos.', 1000, 16, 10, '2026-12-20 20:00-03');
