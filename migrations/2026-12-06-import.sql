-- Import of customer lists (Excel / CSV) for stock and devices.
-- Run once in the Supabase SQL editor of every project that uses this app. Safe to run twice.

-- One row per uploaded file: who imported what, and what is needed to undo it
create table if not exists public.imports (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('stock','devices')),
  file_name text not null default '',
  sheet text not null default '',
  mapping jsonb not null default '{}',     -- customer column -> our field
  rows_total integer not null default 0,
  created_count integer not null default 0,
  updated_count integer not null default 0,
  skipped_count integer not null default 0,
  undo jsonb not null default '[]',        -- previous values of rows the import changed
  undone_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

-- Our own copy keeps a link to the import that created a row, and customer columns we have no field for
alter table public.stock_items add column if not exists import_id uuid references public.imports(id) on delete set null;
alter table public.stock_items add column if not exists extra jsonb not null default '{}';
alter table public.devices add column if not exists import_id uuid references public.imports(id) on delete set null;
alter table public.devices add column if not exists extra jsonb not null default '{}';
create index if not exists stock_items_import on public.stock_items (import_id);
create index if not exists devices_import on public.devices (import_id);

-- Products without a GTIN are told apart by name (as add_stock already does), so two different
-- unnamed-code products on the same shelf no longer collide
drop index if exists public.stock_items_key;
create unique index stock_items_key on public.stock_items
  (lower(location), gtin, lot, coalesce(expiry,'1900-01-01'), (case when gtin = '' then lower(name) else '' end));

alter table public.imports enable row level security;
drop policy if exists "staff read imports" on public.imports;
drop policy if exists "admin writes imports" on public.imports;
create policy "staff read imports" on public.imports for select to authenticated
  using (public.my_role() in ('tech','admin'));
create policy "admin writes imports" on public.imports for all to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
grant select, insert, update, delete on public.imports to authenticated;
