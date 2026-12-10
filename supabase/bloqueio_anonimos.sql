-- Aplicado no projeto Chx em 2026-12-10 (migração xg_bloqueia_anonimos_fora_do_xadrez).
-- Contas anônimas do Xadrez de Guerra só acessam tabelas/funções xg_*; os outros apps do projeto ficam protegidos.
create or replace function public.xg_eh_anonimo() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous')::boolean, false)
$$;
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname not like 'xg\_%'
  loop
    execute format('drop policy if exists xg_sem_anonimos on public.%I', t.relname);
    execute format('create policy xg_sem_anonimos on public.%I as restrictive for all to authenticated using (not public.xg_eh_anonimo()) with check (not public.xg_eh_anonimo())', t.relname);
  end loop;
end $$;
drop policy if exists xg_sem_anonimos on storage.objects;
create policy xg_sem_anonimos on storage.objects as restrictive for all to authenticated
  using (not public.xg_eh_anonimo()) with check (not public.xg_eh_anonimo());
create or replace function public.xg_filtro_requisicao() returns void
language plpgsql stable set search_path = '' as $$
declare caminho text := coalesce(current_setting('request.path', true), '');
begin
  if public.xg_eh_anonimo() and caminho !~ '^/(rpc/)?xg_' then
    raise exception 'Contas anônimas só podem usar o Xadrez de Guerra' using errcode = '42501';
  end if;
end $$;
grant execute on function public.xg_eh_anonimo() to anon, authenticated;
grant execute on function public.xg_filtro_requisicao() to anon, authenticated;
alter role authenticator set pgrst.db_pre_request = 'public.xg_filtro_requisicao';
notify pgrst, 'reload config';
-- IMPORTANTE: ao criar tabela nova para os outros apps, rode de novo o bloco "do $$ ... $$" acima.
