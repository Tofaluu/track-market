-- One row per person: their trades, and the cash they started with, as the browser keeps them.
-- Run once in the Supabase SQL editor. Until it exists, accounts keep working from `transactions` and `profiles`.

create table if not exists public.portfolios (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data -> 'trades') = 'array' and pg_column_size(data) < 2000000),
  -- Goes up by one with each save, so a stale tab can't overwrite a newer portfolio
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.portfolios enable row level security;

create policy "Read your own portfolio" on public.portfolios for select to authenticated using ((select auth.uid()) = user_id);
create policy "Create your own portfolio" on public.portfolios for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Change your own portfolio" on public.portfolios for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select, insert, update on public.portfolios to authenticated;
revoke all on public.portfolios from anon;
