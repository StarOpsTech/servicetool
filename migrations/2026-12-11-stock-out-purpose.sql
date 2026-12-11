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
