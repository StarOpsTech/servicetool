-- Depo & Servis: shared data model (Supabase, eu-central-1)
-- Roles: 'pending' (signed up, waiting approval), 'tech', 'admin'

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null default 'pending' check (role in ('pending','tech','admin')),
  created_at timestamptz not null default now()
);

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, full_name, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''),
          case when not exists (select 1 from public.profiles) then 'admin' else 'pending' end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Stock count
create table public.stock_items (
  id uuid primary key default gen_random_uuid(),
  location text not null default '',
  name text not null default '',
  gtin text not null default '',
  lot text not null default '',
  expiry date,
  serials text[] not null default '{}',
  qty integer not null default 0 check (qty >= 0),
  note text not null default '',
  counted_by uuid references public.profiles(id) default auth.uid(),
  updated_at timestamptz not null default now()
);
create unique index stock_items_key on public.stock_items (lower(location), gtin, lot, coalesce(expiry,'1900-01-01'));

create table public.products (
  gtin text primary key,
  name text not null
);

-- Devices under service
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  name text not null,                 -- model / device name
  manufacturer text not null default '',
  gtin text not null default '',
  serial text not null default '',
  site text not null default '',       -- customer / location
  room text not null default '',
  installed_on date,
  service_interval_months integer check (service_interval_months > 0),
  next_service_on date,
  status text not null default 'active' check (status in ('active','in_repair','retired')),
  note text not null default '',
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index devices_gtin_serial on public.devices (gtin, serial) where serial <> '';

create table public.service_records (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete cascade,
  done_on date not null default current_date,
  kind text not null check (kind in ('maintenance','repair','calibration','installation','inspection')),
  result text not null default 'ok' check (result in ('ok','limited','failed')),
  summary text not null default '',
  technician uuid references public.profiles(id) default auth.uid(),
  next_service_on date,
  created_at timestamptz not null default now()
);

create table public.service_files (
  id uuid primary key default gen_random_uuid(),
  record_id uuid references public.service_records(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  path text not null,                  -- storage path in bucket 'protocols'
  file_name text not null,
  mime text not null default '',
  uploaded_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

-- Keep device.next_service_on in step with the latest record
create or replace function public.bump_next_service() returns trigger
language plpgsql security definer set search_path = public as $$
declare iv int;
begin
  select service_interval_months into iv from public.devices where id = new.device_id;
  update public.devices
     set next_service_on = coalesce(new.next_service_on,
           case when iv is not null then (new.done_on + make_interval(months => iv))::date end,
           next_service_on)
   where id = new.device_id;
  return new;
end $$;
create trigger service_records_bump after insert on public.service_records
  for each row execute function public.bump_next_service();

-- Row level security: approved staff read/write, only admins delete or manage people
alter table public.profiles enable row level security;
alter table public.stock_items enable row level security;
alter table public.products enable row level security;
alter table public.devices enable row level security;
alter table public.service_records enable row level security;
alter table public.service_files enable row level security;

create policy "staff read profiles" on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() in ('tech','admin'));
create policy "admin manages profiles" on public.profiles for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
create policy "self edits name" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and role = public.my_role());

do $$ declare t text; begin
  foreach t in array array['stock_items','products','devices','service_records','service_files'] loop
    execute format('create policy "staff read" on public.%I for select to authenticated using (public.my_role() in (''tech'',''admin''))', t);
    execute format('create policy "staff insert" on public.%I for insert to authenticated with check (public.my_role() in (''tech'',''admin''))', t);
    execute format('create policy "staff update" on public.%I for update to authenticated using (public.my_role() in (''tech'',''admin'')) with check (public.my_role() in (''tech'',''admin''))', t);
    execute format('create policy "admin delete" on public.%I for delete to authenticated using (public.my_role() = ''admin'')', t);
  end loop;
end $$;
-- Techs may still remove a stock row they just added by mistake (undo)
create policy "tech delete own fresh stock" on public.stock_items for delete to authenticated
  using (counted_by = auth.uid() and updated_at > now() - interval '10 minutes');

-- Protocol files (private bucket)
insert into storage.buckets (id, name, public, file_size_limit)
values ('protocols','protocols', false, 20971520);
create policy "staff read protocols" on storage.objects for select to authenticated
  using (bucket_id = 'protocols' and public.my_role() in ('tech','admin'));
create policy "staff upload protocols" on storage.objects for insert to authenticated
  with check (bucket_id = 'protocols' and public.my_role() in ('tech','admin'));
create policy "admin delete protocols" on storage.objects for delete to authenticated
  using (bucket_id = 'protocols' and public.my_role() = 'admin');

-- Atomic "count one more" so two people scanning the same item never lose a count
create or replace function public.add_stock(p_location text, p_name text, p_gtin text, p_lot text,
  p_expiry date, p_serial text, p_qty int, p_note text)
returns public.stock_items language plpgsql security invoker set search_path = public as $$
declare r public.stock_items;
begin
  if public.my_role() not in ('tech','admin') then raise exception 'not allowed'; end if;
  select * into r from public.stock_items
   where lower(location) = lower(coalesce(p_location,'')) and gtin = coalesce(p_gtin,'')
     and lot = coalesce(p_lot,'') and coalesce(expiry,'1900-01-01') = coalesce(p_expiry,'1900-01-01')
     and (gtin <> '' or lower(name) = lower(coalesce(p_name,'')))
   for update;
  if found then
    if coalesce(p_serial,'') <> '' and p_serial = any(r.serials) then
      raise exception 'DUPLICATE_SERIAL';
    end if;
    update public.stock_items set
      qty = qty + greatest(p_qty,1),
      serials = case when coalesce(p_serial,'') <> '' then serials || p_serial else serials end,
      name = case when coalesce(p_name,'') <> '' then p_name else name end,
      note = case when coalesce(p_note,'') <> '' then (case when note = '' then p_note else note || '; ' || p_note end) else note end,
      counted_by = auth.uid(), updated_at = now()
    where id = r.id returning * into r;
  else
    insert into public.stock_items(location,name,gtin,lot,expiry,serials,qty,note)
    values (coalesce(p_location,''), coalesce(p_name,''), coalesce(p_gtin,''), coalesce(p_lot,''), p_expiry,
            case when coalesce(p_serial,'') <> '' then array[p_serial] else '{}' end, greatest(p_qty,1), coalesce(p_note,''))
    returning * into r;
  end if;
  if coalesce(p_gtin,'') <> '' and coalesce(p_name,'') <> '' then
    insert into public.products(gtin,name) values (p_gtin,p_name) on conflict (gtin) do update set name = excluded.name;
  end if;
  return r;
end $$;

-- Live updates for everyone's screens
alter publication supabase_realtime add table public.stock_items, public.devices, public.service_records;

-- Newer Supabase projects don't expose new tables to the API roles automatically
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.stock_items, public.products,
  public.devices, public.service_records, public.service_files to authenticated;
grant execute on function public.add_stock(text,text,text,text,date,text,int,text), public.my_role() to authenticated;

-- Stock out: take a scanned item off the stock atomically (two people can never take the same unit)
create or replace function public.remove_stock(p_id uuid, p_qty int, p_serial text)
returns public.stock_items language plpgsql security invoker set search_path = public as $$
declare r public.stock_items; n int := greatest(coalesce(p_qty,1),1);
begin
  if public.my_role() not in ('tech','admin') then raise exception 'not allowed'; end if;
  select * into r from public.stock_items where id = p_id for update;
  if not found then raise exception 'NOT_IN_STOCK'; end if;
  if coalesce(p_serial,'') <> '' then
    if not (p_serial = any(r.serials)) then raise exception 'SERIAL_NOT_IN_STOCK'; end if;
    n := 1;
  end if;
  if r.qty < n then raise exception 'NOT_ENOUGH:%', r.qty; end if;
  update public.stock_items set
    qty = qty - n,
    serials = case when coalesce(p_serial,'') <> '' then array_remove(serials, p_serial) else serials end,
    counted_by = auth.uid(), updated_at = now()
  where id = p_id returning * into r;
  return r;
end $$;
grant execute on function public.remove_stock(uuid,int,text) to authenticated;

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

-- Bereiche (CVI / DI): stock and devices are kept apart in two areas of the same database.
-- Admins see and manage both. Technicians see only the Bereiche set on their profile (default: both).
-- Enforced by row level security, not only in the app.
-- Run once in the Supabase SQL editor of every project that uses this app, AFTER 2026-12-06-import.sql.
-- Safe to run twice.

-- 1) Which Bereiche a person may work in
alter table public.profiles add column if not exists bereiche text[] not null default '{CVI,DI}';
alter table public.profiles drop constraint if exists profiles_bereiche_check;
alter table public.profiles add constraint profiles_bereiche_check
  check (bereiche <@ array['CVI','DI']::text[] and cardinality(bereiche) >= 1);

create or replace function public.my_bereiche() returns text[]
language sql stable security definer set search_path = public as
$$ select bereiche from public.profiles where id = auth.uid() $$;

-- true if the signed-in, approved user may see / change rows of Bereich b
create or replace function public.can_bereich(b text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'admin' or (p.role = 'tech' and b = any(p.bereiche))
                     from public.profiles p where p.id = auth.uid()), false)
$$;

-- Bereich for rows that arrive without one (older app versions): the person's first allowed Bereich
create or replace function public.default_bereich() returns text
language sql stable security definer set search_path = public as
$$ select coalesce((select bereiche[1] from public.profiles where id = auth.uid()), 'CVI') $$;

-- 2) The column on stock, devices and imports.
--    Existing rows get the Bereich below. >>> Change 'CVI' to 'DI' here if today's data belongs to DI. <<<
do $$ declare t text; begin
  foreach t in array array['stock_items','devices','imports'] loop
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'bereich') then
      execute format('alter table public.%I add column bereich text', t);
      execute format('update public.%I set bereich = %L', t, 'CVI');
    end if;
    execute format('alter table public.%I alter column bereich set default public.default_bereich()', t);
    execute format('alter table public.%I alter column bereich set not null', t);
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_bereich_check');
    execute format('alter table public.%I add constraint %I check (bereich in (''CVI'',''DI''))', t, t || '_bereich_check');
  end loop;
end $$;
create index if not exists stock_items_bereich on public.stock_items (bereich);
create index if not exists devices_bereich on public.devices (bereich);

-- The same product on the same shelf is a separate row in CVI and in DI
drop index if exists public.stock_items_key;
create unique index stock_items_key on public.stock_items
  (bereich, lower(location), gtin, lot, coalesce(expiry,'1900-01-01'), (case when gtin = '' then lower(name) else '' end));

-- 3) Row level security by Bereich
--    People: a person may change their own name, but not their role or Bereiche
drop policy if exists "self edits name" on public.profiles;
create policy "self edits name" on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid() and role = public.my_role() and bereiche = public.my_bereiche());

do $$ declare t text; begin
  foreach t in array array['stock_items','devices'] loop
    execute format('drop policy if exists "staff read" on public.%I', t);
    execute format('drop policy if exists "staff insert" on public.%I', t);
    execute format('drop policy if exists "staff update" on public.%I', t);
    execute format('drop policy if exists "admin delete" on public.%I', t);
    execute format('create policy "staff read" on public.%I for select to authenticated using (public.can_bereich(bereich))', t);
    execute format('create policy "staff insert" on public.%I for insert to authenticated with check (public.can_bereich(bereich))', t);
    execute format('create policy "staff update" on public.%I for update to authenticated using (public.can_bereich(bereich)) with check (public.can_bereich(bereich))', t);
    execute format('create policy "admin delete" on public.%I for delete to authenticated using (public.my_role() = ''admin'')', t);
  end loop;
end $$;
drop policy if exists "tech delete own fresh stock" on public.stock_items;
create policy "tech delete own fresh stock" on public.stock_items for delete to authenticated
  using (counted_by = auth.uid() and updated_at > now() - interval '10 minutes' and public.can_bereich(bereich));

--    Service records and protocol files follow their device
do $$ declare t text; begin
  foreach t in array array['service_records','service_files'] loop
    execute format('drop policy if exists "staff read" on public.%I', t);
    execute format('drop policy if exists "staff insert" on public.%I', t);
    execute format('drop policy if exists "staff update" on public.%I', t);
    execute format('drop policy if exists "admin delete" on public.%I', t);
    execute format('create policy "staff read" on public.%I for select to authenticated using (exists (select 1 from public.devices d where d.id = device_id and public.can_bereich(d.bereich)))', t);
    execute format('create policy "staff insert" on public.%I for insert to authenticated with check (exists (select 1 from public.devices d where d.id = device_id and public.can_bereich(d.bereich)))', t);
    execute format('create policy "staff update" on public.%I for update to authenticated using (exists (select 1 from public.devices d where d.id = device_id and public.can_bereich(d.bereich))) with check (exists (select 1 from public.devices d where d.id = device_id and public.can_bereich(d.bereich)))', t);
    execute format('create policy "admin delete" on public.%I for delete to authenticated using (public.my_role() = ''admin'')', t);
  end loop;
end $$;

--    Protocol files in storage: path is "<device id>/<record id>/<file>"
create or replace function public.can_device_path(p text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare did uuid;
begin
  begin did := split_part(p, '/', 1)::uuid; exception when others then return public.my_role() = 'admin'; end;
  return exists (select 1 from public.devices d where d.id = did and public.can_bereich(d.bereich));
end $$;
drop policy if exists "staff read protocols" on storage.objects;
drop policy if exists "staff upload protocols" on storage.objects;
create policy "staff read protocols" on storage.objects for select to authenticated
  using (bucket_id = 'protocols' and public.can_device_path(name));
create policy "staff upload protocols" on storage.objects for insert to authenticated
  with check (bucket_id = 'protocols' and public.can_device_path(name));

--    Import history: admins only (as before), now with the Bereich it went into
drop policy if exists "staff read imports" on public.imports;
create policy "staff read imports" on public.imports for select to authenticated
  using (public.my_role() = 'admin' or (public.my_role() = 'tech' and public.can_bereich(bereich)));

-- 4) Stock in with a Bereich. The old 8-argument version is replaced; p_bereich may be left out.
drop function if exists public.add_stock(text,text,text,text,date,text,int,text);
create or replace function public.add_stock(p_location text, p_name text, p_gtin text, p_lot text,
  p_expiry date, p_serial text, p_qty int, p_note text, p_bereich text default null)
returns public.stock_items language plpgsql security invoker set search_path = public as $$
declare r public.stock_items; b text := coalesce(nullif(p_bereich,''), public.default_bereich());
begin
  if not public.can_bereich(b) then raise exception 'BEREICH_NOT_ALLOWED'; end if;
  select * into r from public.stock_items
   where bereich = b
     and lower(location) = lower(coalesce(p_location,'')) and gtin = coalesce(p_gtin,'')
     and lot = coalesce(p_lot,'') and coalesce(expiry,'1900-01-01') = coalesce(p_expiry,'1900-01-01')
     and (gtin <> '' or lower(name) = lower(coalesce(p_name,'')))
   for update;
  if found then
    if coalesce(p_serial,'') <> '' and p_serial = any(r.serials) then
      raise exception 'DUPLICATE_SERIAL';
    end if;
    update public.stock_items set
      qty = qty + greatest(p_qty,1),
      serials = case when coalesce(p_serial,'') <> '' then serials || p_serial else serials end,
      name = case when coalesce(p_name,'') <> '' then p_name else name end,
      note = case when coalesce(p_note,'') <> '' then (case when note = '' then p_note else note || '; ' || p_note end) else note end,
      counted_by = auth.uid(), updated_at = now()
    where id = r.id returning * into r;
  else
    insert into public.stock_items(bereich,location,name,gtin,lot,expiry,serials,qty,note)
    values (b, coalesce(p_location,''), coalesce(p_name,''), coalesce(p_gtin,''), coalesce(p_lot,''), p_expiry,
            case when coalesce(p_serial,'') <> '' then array[p_serial] else '{}' end, greatest(p_qty,1), coalesce(p_note,''))
    returning * into r;
  end if;
  if coalesce(p_gtin,'') <> '' and coalesce(p_name,'') <> '' then
    insert into public.products(gtin,name) values (p_gtin,p_name) on conflict (gtin) do update set name = excluded.name;
  end if;
  return r;
end $$;

grant execute on function public.add_stock(text,text,text,text,date,text,int,text,text),
  public.my_bereiche(), public.can_bereich(text), public.default_bereich(), public.can_device_path(text) to authenticated;

-- Tell the API about the new columns / function signature
notify pgrst, 'reload schema';

-- Stock out with a purpose: every item taken out is recorded with what it was used for.
--   customer: sent to a customer -> customer number; free of charge or to be invoiced.
--             "To be invoiced" creates an invoice request that accounting works through (status list).
--   repair:   used to repair a device -> linked to the device (serial number).
-- Run once in the Supabase SQL editor of every project that uses this app, AFTER 2026-12-09-bereich.sql.
-- Safe to run twice.

create table if not exists public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  stock_item_id uuid references public.stock_items(id) on delete set null,
  bereich text not null default public.default_bereich() check (bereich in ('CVI','DI')),
  -- what was taken (copied, so the record stays readable when the stock row changes or is deleted)
  name text not null default '',
  gtin text not null default '',
  lot text not null default '',
  expiry date,
  serial text not null default '',
  location text not null default '',
  qty integer not null check (qty > 0),
  -- what it was used for
  purpose text not null check (purpose in ('customer','repair')),
  customer_no text not null default '',
  customer_name text not null default '',
  billing text check (billing in ('foc','invoice')),          -- customer only: free of charge / to be invoiced
  device_id uuid references public.devices(id) on delete set null,
  device_serial text not null default '',
  device_name text not null default '',
  note text not null default '',
  -- invoice request (billing = 'invoice'): open -> sent to accounting -> invoiced, or cancelled
  invoice_status text check (invoice_status in ('open','sent','invoiced','cancelled')),
  invoice_no text not null default '',
  invoice_note text not null default '',
  invoice_by uuid references public.profiles(id),
  invoice_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  constraint stock_moves_link_check check (
    (purpose = 'customer' and customer_no <> '' and billing is not null and device_id is null)
    or (purpose = 'repair' and (device_id is not null or device_serial <> '') and billing is null)),
  constraint stock_moves_invoice_check check ((billing = 'invoice') = (invoice_status is not null))
);
create index if not exists stock_moves_created on public.stock_moves (created_at desc);
create index if not exists stock_moves_device on public.stock_moves (device_id);
create index if not exists stock_moves_invoice on public.stock_moves (invoice_status) where invoice_status is not null;
create index if not exists stock_moves_customer on public.stock_moves (lower(customer_no));

alter table public.stock_moves enable row level security;
drop policy if exists "staff read" on public.stock_moves;
drop policy if exists "staff insert" on public.stock_moves;
drop policy if exists "staff update" on public.stock_moves;
drop policy if exists "admin delete" on public.stock_moves;
drop policy if exists "tech delete own fresh move" on public.stock_moves;
create policy "staff read" on public.stock_moves for select to authenticated using (public.can_bereich(bereich));
create policy "staff insert" on public.stock_moves for insert to authenticated
  with check (public.can_bereich(bereich) and created_by = auth.uid());
-- rows are written through take_out(); afterwards staff may correct them and move invoice requests along
create policy "staff update" on public.stock_moves for update to authenticated
  using (public.can_bereich(bereich)) with check (public.can_bereich(bereich));
create policy "admin delete" on public.stock_moves for delete to authenticated using (public.my_role() = 'admin');
-- "Undo last action" right after taking something out
create policy "tech delete own fresh move" on public.stock_moves for delete to authenticated
  using (created_by = auth.uid() and created_at > now() - interval '10 minutes' and public.can_bereich(bereich));
grant select, insert, update, delete on public.stock_moves to authenticated;

-- Take an item out of stock and record why, in one step: either both happen or neither.
create or replace function public.take_out(p_id uuid, p_qty int, p_serial text, p_purpose text,
  p_customer_no text default '', p_customer_name text default '', p_billing text default null,
  p_device_id uuid default null, p_device_serial text default '', p_note text default '')
returns public.stock_moves language plpgsql security invoker set search_path = public as $$
declare s public.stock_items; d public.devices; m public.stock_moves; n int;
begin
  if p_purpose not in ('customer','repair') then raise exception 'PURPOSE_REQUIRED'; end if;
  if p_purpose = 'customer' then
    if coalesce(trim(p_customer_no),'') = '' then raise exception 'CUSTOMER_REQUIRED'; end if;
    if coalesce(p_billing,'') not in ('foc','invoice') then raise exception 'BILLING_REQUIRED'; end if;
  else
    if p_device_id is not null then
      select * into d from public.devices where id = p_device_id;
      if not found then raise exception 'DEVICE_NOT_FOUND'; end if;
    elsif coalesce(trim(p_device_serial),'') = '' then raise exception 'DEVICE_REQUIRED'; end if;
  end if;
  select * into s from public.stock_items where id = p_id;
  n := case when coalesce(p_serial,'') <> '' then 1 else greatest(coalesce(p_qty,1),1) end;
  perform public.remove_stock(p_id, n, p_serial);   -- locks the row, checks the quantity, raises on problems
  insert into public.stock_moves(stock_item_id, bereich, name, gtin, lot, expiry, serial, location, qty,
      purpose, customer_no, customer_name, billing, device_id, device_serial, device_name, note, invoice_status)
  values (s.id, s.bereich, s.name, s.gtin, s.lot, s.expiry, coalesce(p_serial,''), s.location, n, p_purpose,
      case when p_purpose = 'customer' then trim(p_customer_no) else '' end,
      case when p_purpose = 'customer' then trim(coalesce(p_customer_name,'')) else '' end,
      case when p_purpose = 'customer' then p_billing end,
      case when p_purpose = 'repair' then d.id end,
      case when p_purpose = 'repair' then coalesce(nullif(d.serial,''), trim(coalesce(p_device_serial,''))) else '' end,
      case when p_purpose = 'repair' then coalesce(d.name,'') else '' end,
      trim(coalesce(p_note,'')),
      case when p_purpose = 'customer' and p_billing = 'invoice' then 'open' end)
  returning * into m;
  return m;
end $$;
grant execute on function public.take_out(uuid,int,text,text,text,text,text,uuid,text,text) to authenticated;

-- Live updates for the invoice request list
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'stock_moves') then
    alter publication supabase_realtime add table public.stock_moves;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Alerts and reports: minimum stock level and part cost per product (migrations/2026-12-11-alerts-reports.sql)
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
