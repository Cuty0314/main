begin;

create type public.part_cost_source as enum ('initial_import', 'manual_import', 'supplier_quote');
create type public.stock_request_status as enum ('pending', 'partially_fulfilled', 'fulfilled', 'cancelled');
create type public.inventory_operation_kind as enum ('receipt', 'extraction', 'transfer', 'adjustment');
create type public.inventory_operation_status as enum ('pending_approval', 'approved', 'rejected');

create table public.providers (
  id uuid primary key default gen_random_uuid(),
  cuit text not null unique check (cuit ~ '^[0-9]{11}$'),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);
create table public.parts (
  id uuid primary key default gen_random_uuid(),
  manufacturer_code text not null unique check (length(trim(manufacturer_code)) > 0),
  internal_code text not null unique check (length(trim(internal_code)) > 0),
  description text not null check (length(trim(description)) > 0),
  category text not null check (length(trim(category)) > 0),
  brand text not null check (length(trim(brand)) > 0),
  model text not null check (length(trim(model)) > 0),
  provider_id uuid not null references public.providers(id) on delete restrict,
  reference_cost numeric(14,2) not null check (reference_cost >= 0),
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.part_cost_history (
  id bigint generated always as identity primary key,
  part_id uuid not null references public.parts(id) on delete restrict,
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  source public.part_cost_source not null,
  source_reference text,
  recorded_by uuid references public.profiles(user_id) on delete set null,
  recorded_at timestamptz not null default now()
);
create index part_cost_history_latest_idx on public.part_cost_history(part_id, recorded_at desc, id desc);
create table public.part_units (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.parts(id) on delete restrict,
  serial_number text not null check (length(trim(serial_number)) > 0),
  barcode_value text not null check (length(trim(barcode_value)) > 0),
  depot_id uuid references public.depots(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (part_id, serial_number)
);
create unique index part_units_unique_factory_serial on public.part_units(part_id, serial_number) where lower(serial_number) <> 'sin número de serie';
create index part_units_available_idx on public.part_units(part_id, depot_id) where depot_id is not null;

create table public.stock_requests (
  id uuid primary key default gen_random_uuid(),
  request_number bigint generated always as identity unique,
  requested_by uuid not null references public.profiles(user_id) on delete restrict,
  destination_depot_id uuid not null references public.depots(id) on delete restrict,
  status public.stock_request_status not null default 'pending',
  submitted_at timestamptz not null default now(),
  fulfilled_at timestamptz,
  check (fulfilled_at is null or status = 'fulfilled')
);
create table public.stock_request_lines (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.stock_requests(id) on delete restrict,
  part_id uuid not null references public.parts(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  fulfilled_quantity integer not null default 0 check (fulfilled_quantity between 0 and quantity),
  unique (request_id, part_id)
);
create table public.inventory_operations (
  id uuid primary key default gen_random_uuid(),
  operation_number bigint generated always as identity unique,
  kind public.inventory_operation_kind not null,
  status public.inventory_operation_status not null default 'pending_approval',
  part_id uuid not null references public.parts(id) on delete restrict,
  source_depot_id uuid references public.depots(id) on delete restrict,
  destination_depot_id uuid references public.depots(id) on delete restrict,
  request_line_id uuid references public.stock_request_lines(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  created_by uuid not null references public.profiles(user_id) on delete restrict,
  responsible_approved_by uuid references public.profiles(user_id) on delete restrict,
  responsible_approved_at timestamptz,
  approved_by uuid references public.profiles(user_id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  notes text,
  check (source_depot_id is distinct from destination_depot_id),
  check ((status = 'approved') = (approved_at is not null and approved_by is not null))
);
create table public.inventory_operation_units (
  operation_id uuid not null references public.inventory_operations(id) on delete restrict,
  unit_id uuid not null references public.part_units(id) on delete restrict,
  primary key (operation_id, unit_id)
);
create table public.purchase_replenishment_needs (
  id uuid primary key default gen_random_uuid(),
  request_line_id uuid not null unique references public.stock_request_lines(id) on delete restrict,
  part_id uuid not null references public.parts(id) on delete restrict,
  central_depot_id uuid not null references public.depots(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  status text not null default 'open' check (status in ('open', 'linked_to_purchase', 'fulfilled')),
  created_at timestamptz not null default now()
);
create table public.inventory_audit_events (
  id bigint generated always as identity primary key,
  actor_user_id uuid references public.profiles(user_id) on delete set null,
  event_type text not null check (length(trim(event_type)) > 0),
  entity_table text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index stock_requests_fifo_idx on public.stock_requests(destination_depot_id, submitted_at, request_number) where status in ('pending', 'partially_fulfilled');
create index request_lines_part_idx on public.stock_request_lines(part_id, request_id);
create index inventory_operations_queue_idx on public.inventory_operations(status, created_at);
create index inventory_audit_events_created_idx on public.inventory_audit_events(created_at desc);

grant usage on type public.part_cost_source, public.stock_request_status, public.inventory_operation_kind, public.inventory_operation_status to authenticated;
revoke all on public.providers, public.parts, public.part_cost_history, public.part_units, public.stock_requests, public.stock_request_lines, public.inventory_operations, public.inventory_operation_units, public.purchase_replenishment_needs, public.inventory_audit_events from anon, authenticated;
grant select on public.providers, public.parts, public.part_cost_history, public.part_units, public.stock_requests, public.stock_request_lines, public.inventory_operations, public.inventory_operation_units, public.purchase_replenishment_needs, public.inventory_audit_events to authenticated;

alter table public.providers enable row level security;
alter table public.parts enable row level security;
alter table public.part_cost_history enable row level security;
alter table public.part_units enable row level security;
alter table public.stock_requests enable row level security;
alter table public.stock_request_lines enable row level security;
alter table public.inventory_operations enable row level security;
alter table public.inventory_operation_units enable row level security;
alter table public.purchase_replenishment_needs enable row level security;
alter table public.inventory_audit_events enable row level security;
create policy providers_select_active on public.providers for select to authenticated using ((select public.is_app_user_active()));
create policy parts_select_active on public.parts for select to authenticated using ((select public.is_app_user_active()));
create policy part_cost_history_select_active on public.part_cost_history for select to authenticated using ((select public.is_app_user_active()));
create policy part_units_select_active on public.part_units for select to authenticated using ((select public.is_app_user_active()));
create policy requests_select_visible on public.stock_requests for select to authenticated using (requested_by = (select auth.uid()) or (select public.has_app_role('admin')) or exists (select 1 from public.depot_responsibles dr where dr.depot_id = destination_depot_id and dr.user_id = (select auth.uid())));
create policy request_lines_select_visible on public.stock_request_lines for select to authenticated using (exists (select 1 from public.stock_requests r where r.id = request_id and (r.requested_by = (select auth.uid()) or (select public.has_app_role('admin')) or exists (select 1 from public.depot_responsibles dr where dr.depot_id = r.destination_depot_id and dr.user_id = (select auth.uid())))));
create policy inventory_operations_select_involved on public.inventory_operations for select to authenticated using (created_by = (select auth.uid()) or (select public.has_app_role('admin')) or exists (select 1 from public.depot_responsibles dr where dr.user_id = (select auth.uid()) and dr.depot_id in (source_depot_id, destination_depot_id)));
create policy operation_units_select_visible on public.inventory_operation_units for select to authenticated using (exists (select 1 from public.inventory_operations o where o.id = operation_id and (o.created_by = (select auth.uid()) or (select public.has_app_role('admin')) or exists (select 1 from public.depot_responsibles dr where dr.user_id = (select auth.uid()) and dr.depot_id in (o.source_depot_id, o.destination_depot_id)))));
create policy replenishment_needs_select on public.purchase_replenishment_needs for select to authenticated using ((select public.has_app_role('admin')) or exists (select 1 from public.depot_responsibles dr where dr.depot_id = central_depot_id and dr.user_id = (select auth.uid())));
create policy inventory_audit_select_admin on public.inventory_audit_events for select to authenticated using ((select public.has_app_role('admin')));

create or replace function public.submit_stock_request(p_part_id uuid, p_quantity integer, p_destination_depot_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_request uuid;
begin
  if not public.is_app_user_active() then raise exception 'Active application account required'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'Quantity must be a positive integer'; end if;
  if not exists (select 1 from public.parts p where p.id = p_part_id) then raise exception 'Part not found'; end if;
  if not exists (select 1 from public.depots d where d.id = p_destination_depot_id) then raise exception 'Depot not found'; end if;
  insert into public.stock_requests(requested_by, destination_depot_id) values (v_uid, p_destination_depot_id) returning id into v_request;
  insert into public.stock_request_lines(request_id, part_id, quantity) values (v_request, p_part_id, p_quantity);
  insert into public.inventory_audit_events(actor_user_id, event_type, entity_table, entity_id, details) values (v_uid, 'stock_request.submitted', 'stock_requests', v_request, jsonb_build_object('part_id', p_part_id, 'quantity', p_quantity, 'destination_depot_id', p_destination_depot_id));
  return v_request;
end;
$$;

create or replace function public.create_inventory_operation(p_kind public.inventory_operation_kind, p_part_id uuid, p_source_depot_id uuid, p_destination_depot_id uuid, p_quantity integer, p_notes text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_depot uuid; v_operation uuid;
begin
  if not public.is_app_user_active() then raise exception 'Active application account required'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'Quantity must be a positive integer'; end if;
  if not (select public.has_app_role('stock_responsible')) then raise exception 'Stock responsible role required'; end if;
  select depot_id into v_depot from public.depot_responsibles where user_id = v_uid;
  if v_depot is null or (v_depot is distinct from p_source_depot_id and v_depot is distinct from p_destination_depot_id) then raise exception 'Operation must involve the responsible depot'; end if;
  if p_kind = 'adjustment' and not (select public.has_app_role('admin')) then raise exception 'Adjustments require an administrator'; end if;
  if p_kind = 'transfer' and (p_source_depot_id is null or p_destination_depot_id is null) then raise exception 'Transfers need source and destination depots'; end if;
  if p_kind = 'extraction' and p_source_depot_id is null then raise exception 'Extraction needs a source depot'; end if;
  if p_kind = 'receipt' and p_destination_depot_id is null then raise exception 'Receipt needs a destination depot'; end if;
  insert into public.inventory_operations(kind, part_id, source_depot_id, destination_depot_id, quantity, created_by, notes) values (p_kind, p_part_id, p_source_depot_id, p_destination_depot_id, p_quantity, v_uid, p_notes) returning id into v_operation;
  insert into public.inventory_audit_events(actor_user_id, event_type, entity_table, entity_id, details) values (v_uid, 'inventory_operation.created', 'inventory_operations', v_operation, jsonb_build_object('kind', p_kind, 'part_id', p_part_id, 'quantity', p_quantity));
  return v_operation;
end;
$$;

revoke all on function public.submit_stock_request(uuid, integer, uuid) from public, anon;
grant execute on function public.submit_stock_request(uuid, integer, uuid) to authenticated;
revoke all on function public.create_inventory_operation(public.inventory_operation_kind, uuid, uuid, uuid, integer, text) from public, anon;
grant execute on function public.create_inventory_operation(public.inventory_operation_kind, uuid, uuid, uuid, integer, text) to authenticated;


-- Repetir la leyenda de unidades sin número de serie es válido; cada unidad conserva su UUID interno.
alter table public.part_units drop constraint part_units_part_id_serial_number_key;
drop index if exists public.part_units_unique_factory_serial;
create unique index part_units_unique_factory_serial on public.part_units(part_id, serial_number) where lower(serial_number) <> 'sin número de serie';
create index part_units_barcode_idx on public.part_units(barcode_value);

create or replace function public.import_inventory_rows(p_depot_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_row jsonb;
  v_provider uuid;
  v_part uuid;
  v_unit uuid;
  v_count integer := 0;
  v_previous_cost numeric(14,2);
  v_serial text;
  v_provider_cuit text;
  v_manufacturer text;
  v_internal text;
begin
  if not public.is_app_user_active() then raise exception 'Active application account required'; end if;
  if not (select public.has_app_role('admin')) then raise exception 'Administrator role required to import the catalog'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 500 then raise exception 'Import must contain between 1 and 500 rows'; end if;
  if not exists (select 1 from public.depots where id = p_depot_id) then raise exception 'Depot not found'; end if;
  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_manufacturer := trim(v_row->>'manufacturer_code');
    v_internal := trim(v_row->>'internal_code');
    v_serial := coalesce(nullif(trim(v_row->>'serial_number'), ''), 'sin número de serie');
    v_provider_cuit := regexp_replace(coalesce(v_row->>'provider_cuit', ''), '[^0-9]', '', 'g');
    if nullif(trim(coalesce(v_row->>'barcode_value','')), '') is not null then raise exception 'Barcode values must be generated by the application'; end if;
    if v_manufacturer = '' or v_internal = '' or trim(coalesce(v_row->>'description','')) = '' or trim(coalesce(v_row->>'category','')) = '' or trim(coalesce(v_row->>'brand','')) = '' or trim(coalesce(v_row->>'model','')) = '' or length(v_provider_cuit) <> 11 or trim(coalesce(v_row->>'provider_name','')) = '' or coalesce((v_row->>'reference_cost')::numeric, -1) < 0 then
      raise exception 'Invalid required fields in import row';
    end if;
    insert into public.providers(cuit,name) values (v_provider_cuit, trim(v_row->>'provider_name'))
      on conflict (cuit) do update set name = excluded.name returning id into v_provider;
    select id, reference_cost into v_part, v_previous_cost from public.parts where manufacturer_code = v_manufacturer;
    if v_part is null then
      insert into public.parts(manufacturer_code,internal_code,description,category,brand,model,provider_id,reference_cost,created_by)
      values (v_manufacturer,v_internal,trim(v_row->>'description'),trim(v_row->>'category'),trim(v_row->>'brand'),trim(v_row->>'model'),v_provider,(v_row->>'reference_cost')::numeric,v_uid)
      returning id into v_part;
      insert into public.part_cost_history(part_id,unit_cost,source,recorded_by) values (v_part,(v_row->>'reference_cost')::numeric,'initial_import',v_uid);
    else
      if exists (select 1 from public.parts where id = v_part and (internal_code <> v_internal or provider_id <> v_provider)) then raise exception 'Part code already exists with a different internal code or provider'; end if;
      if v_previous_cost is distinct from (v_row->>'reference_cost')::numeric then
        update public.parts set reference_cost = (v_row->>'reference_cost')::numeric, description = trim(v_row->>'description'), category = trim(v_row->>'category'), brand = trim(v_row->>'brand'), model = trim(v_row->>'model') where id = v_part;
        insert into public.part_cost_history(part_id,unit_cost,source,recorded_by) values (v_part,(v_row->>'reference_cost')::numeric,'manual_import',v_uid);
      end if;
    end if;
    insert into public.part_units(part_id,serial_number,barcode_value,depot_id)
      values (v_part,v_serial,case when lower(v_serial) = 'sin número de serie' then 'NS-' || v_part::text else 'SN-' || gen_random_uuid()::text end,p_depot_id)
      returning id into v_unit;
    update public.part_units set barcode_value = 'NS-' || v_part::text where id = v_unit and lower(v_serial) = 'sin número de serie';
    v_count := v_count + 1;
  end loop;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,details)
    values (v_uid,'inventory.imported','part_units',jsonb_build_object('depot_id',p_depot_id,'unit_count',v_count));
  return jsonb_build_object('imported_units',v_count);
end;
$$;
revoke all on function public.import_inventory_rows(uuid,jsonb) from public, anon;
grant execute on function public.import_inventory_rows(uuid,jsonb) to authenticated;

create or replace function public.get_central_reorder_alerts()
returns table(part_id uuid, manufacturer_code text, internal_code text, description text, available_after_pending bigint, reference_cost numeric)
language sql stable security definer set search_path = '' as $$
  with central as (select id from public.depots where kind = 'central'),
  on_hand as (select u.part_id, count(*)::bigint as qty from public.part_units u join central c on c.id = u.depot_id group by u.part_id),
  demand as (
    select l.part_id, sum(l.quantity - l.fulfilled_quantity)::bigint as qty
    from public.stock_request_lines l join public.stock_requests r on r.id = l.request_id
    where r.status in ('pending', 'partially_fulfilled') group by l.part_id
  )
  select p.id, p.manufacturer_code, p.internal_code, p.description,
    coalesce(h.qty,0) - coalesce(d.qty,0), p.reference_cost
  from public.parts p left join on_hand h on h.part_id = p.id left join demand d on d.part_id = p.id
  where public.is_app_user_active() and coalesce(h.qty,0) - coalesce(d.qty,0) < 3;
$$;
revoke all on function public.get_central_reorder_alerts() from public, anon;
grant execute on function public.get_central_reorder_alerts() to authenticated;


create or replace function public.get_inventory_counts()
returns table(part_id uuid, depot_id uuid, quantity bigint)
language sql stable security definer set search_path = '' as $$
  select u.part_id, u.depot_id, count(*)::bigint
  from public.part_units u
  where public.is_app_user_active() and u.depot_id is not null
  group by u.part_id, u.depot_id;
$$;
revoke all on function public.get_inventory_counts() from public, anon;
grant execute on function public.get_inventory_counts() to authenticated;
commit;
