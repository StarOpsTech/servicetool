-- Alerts and reports: a minimum stock level and a part cost per product.
--   min_qty:   the Home screen warns when the total stock of the product (all locations) falls below it.
--   unit_cost: what one unit costs us (EUR). Reports use it to value parts given free of charge.
-- One row per product and Bereich. Products are told apart like in the stock list:
--   by GTIN, or by name when there is no GTIN (pkey = 'n:' || lower(name)).
-- Everyone sees the levels of their Bereiche; only admins set them.
-- Run once in the Supabase SQL editor of every project that uses this app, AFTER 2026-12-11-stock-out-purpose.sql.
-- Safe to run twice.

create table if not exists public.product_levels (
  id uuid primary key default gen_random_uuid(),
  bereich text not null default public.default_bereich() check (bereich in ('CVI','DI')),
  pkey text not null check (pkey <> ''),
  gtin text not null default '',
  name text not null default '',
  min_qty integer check (min_qty >= 0),
  unit_cost numeric(12,2) check (unit_cost >= 0),
  updated_by uuid references public.profiles(id) default auth.uid(),
  updated_at timestamptz not null default now()
);
create unique index if not exists product_levels_key on public.product_levels (bereich, pkey);

alter table public.product_levels enable row level security;
drop policy if exists "staff read" on public.product_levels;
drop policy if exists "admin insert" on public.product_levels;
drop policy if exists "admin update" on public.product_levels;
drop policy if exists "admin delete" on public.product_levels;
create policy "staff read" on public.product_levels for select to authenticated using (public.can_bereich(bereich));
create policy "admin insert" on public.product_levels for insert to authenticated with check (public.my_role() = 'admin');
create policy "admin update" on public.product_levels for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy "admin delete" on public.product_levels for delete to authenticated using (public.my_role() = 'admin');
grant select, insert, update, delete on public.product_levels to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'product_levels') then
    alter publication supabase_realtime add table public.product_levels;
  end if;
end $$;

notify pgrst, 'reload schema';
