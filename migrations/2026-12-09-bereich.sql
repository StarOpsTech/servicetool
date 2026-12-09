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
