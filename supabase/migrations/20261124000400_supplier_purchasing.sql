begin;
alter table public.part_units drop constraint if exists part_units_part_id_serial_number_key;
alter table public.purchase_replenishment_needs drop constraint if exists purchase_replenishment_needs_quantity_check;
alter table public.purchase_replenishment_needs add constraint purchase_replenishment_needs_quantity_check check(quantity>=0);

create type public.supplier_order_status as enum ('pending_approval','approved','partially_received','received','rejected');
create type public.supplier_payment_method as enum ('cheque','transferencia','tarjeta_credito','efectivo');

create table public.supplier_quote_requests (
 id uuid primary key default gen_random_uuid(), part_id uuid not null references public.parts(id) on delete restrict,
 provider_id uuid not null references public.providers(id) on delete restrict, requested_by uuid not null references public.profiles(user_id) on delete restrict,
 requested_at timestamptz not null default now(), status text not null default 'pending' check(status in ('pending','quoted'))
);
create unique index supplier_quote_one_pending_part on public.supplier_quote_requests(part_id) where status='pending';
create table public.supplier_quotes (
 id uuid primary key default gen_random_uuid(), quote_request_id uuid not null references public.supplier_quote_requests(id) on delete restrict,
 provider_id uuid not null references public.providers(id) on delete restrict, quoted_on date not null,
 unit_cost numeric(14,2) not null check(unit_cost>=0), reference_note text check(reference_note is null or length(reference_note)<=1000),
 recorded_by uuid not null references public.profiles(user_id) on delete restrict, recorded_at timestamptz not null default now()
);
create table public.supplier_orders (
 id uuid primary key default gen_random_uuid(), order_number bigint generated always as identity unique,
 provider_id uuid not null references public.providers(id) on delete restrict, status public.supplier_order_status not null default 'pending_approval',
 created_by uuid not null references public.profiles(user_id) on delete restrict, created_at timestamptz not null default now(),
 approved_by uuid references public.profiles(user_id) on delete restrict, approved_at timestamptz,
 check ((status in ('approved','partially_received','received'))=(approved_by is not null and approved_at is not null))
);
create table public.supplier_order_lines (
 id uuid primary key default gen_random_uuid(), order_id uuid not null references public.supplier_orders(id) on delete restrict,
 part_id uuid not null references public.parts(id) on delete restrict, quantity integer not null check(quantity>0),
 unit_cost numeric(14,2) not null check(unit_cost>=0), unique(order_id,part_id)
);
create table public.supplier_receipts (
 id uuid primary key default gen_random_uuid(), receipt_number bigint generated always as identity unique,
 order_id uuid not null references public.supplier_orders(id) on delete restrict,
 received_by uuid not null references public.profiles(user_id) on delete restrict, received_at timestamptz not null default now()
);
create table public.supplier_receipt_lines (
 id uuid primary key default gen_random_uuid(), receipt_id uuid not null references public.supplier_receipts(id) on delete restrict,
 order_line_id uuid not null references public.supplier_order_lines(id) on delete restrict,
 quantity integer not null check(quantity>0), unit_cost numeric(14,2) not null check(unit_cost>=0)
);
create table public.supplier_payables (
 id uuid primary key default gen_random_uuid(), receipt_line_id uuid not null unique references public.supplier_receipt_lines(id) on delete restrict,
 provider_id uuid not null references public.providers(id) on delete restrict, amount numeric(14,2) not null check(amount>=0),
 paid_amount numeric(14,2) not null default 0 check(paid_amount>=0 and paid_amount<=amount), created_at timestamptz not null default now()
);
create table public.supplier_payments (
 id uuid primary key default gen_random_uuid(), payable_id uuid not null references public.supplier_payables(id) on delete restrict,
 amount numeric(14,2) not null check(amount>0), method public.supplier_payment_method not null,
 reference_note text check(reference_note is null or length(reference_note)<=500),
 recorded_by uuid not null references public.profiles(user_id) on delete restrict, paid_at timestamptz not null default now()
);

create or replace function public.is_central_stock_responsible()
returns boolean language sql stable security definer set search_path='' as $$
 select (select public.has_app_role('stock_responsible')) and exists(
  select 1 from public.depot_responsibles dr join public.depots d on d.id=dr.depot_id
  where dr.user_id=(select auth.uid()) and d.kind='central');
$$;
do $$
declare t text;
begin
 foreach t in array array['supplier_quote_requests','supplier_quotes','supplier_orders','supplier_order_lines','supplier_receipts','supplier_receipt_lines','supplier_payables','supplier_payments'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon, authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select public.is_app_user_active()) and ((select public.has_app_role(''admin'')) or (select public.is_central_stock_responsible())))',t||'_select',t);
 end loop;
end $$;
grant usage on type public.supplier_order_status,public.supplier_payment_method to authenticated;



create or replace function public.create_supplier_quote_request(p_part_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_provider uuid; v_actor uuid:=(select auth.uid());
begin
 if not public.is_app_user_active() or not public.is_central_stock_responsible() then raise exception 'Central responsible required'; end if;
 select provider_id into v_provider from public.parts where id=p_part_id;
 if not found then raise exception 'Part not found'; end if;
 insert into public.supplier_quote_requests(part_id,provider_id,requested_by) values(p_part_id,v_provider,v_actor) returning id into v_id;
 insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
 values(v_actor,'supplier_quote.requested','supplier_quote_requests',v_id,jsonb_build_object('part_id',p_part_id));
 return v_id;
end $$;

create or replace function public.record_supplier_quote(p_quote_request_id uuid,p_quoted_on date,p_unit_cost numeric,p_reference_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_q public.supplier_quote_requests%rowtype; v_id uuid; v_actor uuid:=(select auth.uid());
begin
 if not public.is_app_user_active() or not public.is_central_stock_responsible() then raise exception 'Central responsible required'; end if;
 if p_quoted_on is null or p_quoted_on>(now() at time zone 'America/Argentina/Buenos_Aires')::date or p_unit_cost is null or p_unit_cost<0 or length(coalesce(p_reference_note,''))>1000 then raise exception 'Invalid quote values'; end if;
 select * into v_q from public.supplier_quote_requests where id=p_quote_request_id for update;
 if not found or v_q.status<>'pending' then raise exception 'Quote request is not pending'; end if;
 insert into public.supplier_quotes(quote_request_id,provider_id,quoted_on,unit_cost,reference_note,recorded_by)
 values(v_q.id,v_q.provider_id,p_quoted_on,p_unit_cost,nullif(trim(p_reference_note),''),v_actor) returning id into v_id;
 update public.supplier_quote_requests set status='quoted' where id=v_q.id;
 update public.parts set reference_cost=p_unit_cost where id=v_q.part_id and p_quoted_on >= coalesce((select max(sq.quoted_on) from public.supplier_quotes sq join public.supplier_quote_requests qr on qr.id=sq.quote_request_id where qr.part_id=v_q.part_id),p_quoted_on);
 insert into public.part_cost_history(part_id,unit_cost,source,source_reference,recorded_by)
 values(v_q.part_id,p_unit_cost,'supplier_quote',coalesce(nullif(trim(p_reference_note),''),'Presupuesto '||p_quoted_on::text),v_actor);
 insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
 values(v_actor,'supplier_quote.recorded','supplier_quotes',v_id,jsonb_build_object('part_id',v_q.part_id,'unit_cost',p_unit_cost,'quoted_on',p_quoted_on));
 return v_id;
end $$;

create or replace function public.create_supplier_order(p_lines jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=(select auth.uid()); v_provider uuid; v_part_provider uuid; v_part uuid; v_qty integer; v_cost numeric; v_id uuid; x jsonb;
begin
 if not public.is_app_user_active() or not public.is_central_stock_responsible() then raise exception 'Central responsible required'; end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'At least one order line required'; end if;
 for x in select value from jsonb_array_elements(p_lines) loop
  begin v_part:=(x->>'part_id')::uuid; v_qty:=(x->>'quantity')::integer; exception when others then raise exception 'Invalid order line'; end;
  if v_qty is null or v_qty<1 then raise exception 'Quantity must be positive'; end if;
  select provider_id into v_part_provider from public.parts where id=v_part;
  if not found then raise exception 'Part not found'; end if;
  if v_provider is null then v_provider:=v_part_provider; elsif v_provider<>v_part_provider then raise exception 'One supplier per order'; end if;
 end loop;
 insert into public.supplier_orders(provider_id,created_by) values(v_provider,v_actor) returning id into v_id;
 for x in select value from jsonb_array_elements(p_lines) loop
  v_part:=(x->>'part_id')::uuid; v_qty:=(x->>'quantity')::integer;
  select reference_cost into v_cost from public.parts where id=v_part;
  insert into public.supplier_order_lines(order_id,part_id,quantity,unit_cost) values(v_id,v_part,v_qty,v_cost);
 end loop;
 insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
 values(v_actor,'supplier_order.created','supplier_orders',v_id,jsonb_build_object('provider_id',v_provider));
 return v_id;
end $$;

create or replace function public.admin_approve_supplier_order(p_order_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=(select auth.uid());
begin
 if not public.is_app_user_active() or not (select public.has_app_role('admin')) then raise exception 'Administrator required'; end if;
 update public.supplier_orders set status='approved',approved_by=v_actor,approved_at=now() where id=p_order_id and status='pending_approval';
 if not found then raise exception 'Order not pending approval'; end if;
 insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
 values(v_actor,'supplier_order.approved','supplier_orders',p_order_id,'{}');
end $$;

create or replace function public.receive_supplier_order_line(p_order_line_id uuid,p_quantity integer,p_serial_numbers jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=(select auth.uid()); v_line public.supplier_order_lines%rowtype; v_order public.supplier_orders%rowtype; v_received integer; v_receipt uuid; v_rl uuid; v_central uuid; v_serial text; v_req record; v_need_qty integer; v_need_row record; v_cover integer; v_to_cover integer;
begin
 if not public.is_app_user_active() or not public.is_central_stock_responsible() then raise exception 'Central responsible required'; end if;
 if p_quantity is null or p_quantity<1 or jsonb_typeof(p_serial_numbers)<>'array' or jsonb_array_length(p_serial_numbers)<>p_quantity then raise exception 'Quantity and serial list must match'; end if;
 select * into v_line from public.supplier_order_lines where id=p_order_line_id for update;
 if not found then raise exception 'Order line not found'; end if;
 select * into v_order from public.supplier_orders where id=v_line.order_id for update;
 if v_order.status not in ('approved','partially_received') then raise exception 'Order must be approved'; end if;
 select coalesce(sum(quantity),0)::integer into v_received from public.supplier_receipt_lines where order_line_id=v_line.id;
 if p_quantity>v_line.quantity-v_received then raise exception 'Receipt exceeds balance'; end if;
 select id into v_central from public.depots where kind='central';
 insert into public.supplier_receipts(order_id,received_by) values(v_order.id,v_actor) returning id into v_receipt;
 insert into public.supplier_receipt_lines(receipt_id,order_line_id,quantity,unit_cost) values(v_receipt,v_line.id,p_quantity,v_line.unit_cost) returning id into v_rl;
 for v_serial in select value #>> '{}' from jsonb_array_elements(p_serial_numbers) loop
  v_serial:=coalesce(nullif(trim(v_serial),''),'sin número de serie');
  if lower(v_serial)<>'sin número de serie' and exists(select 1 from public.part_units where part_id=v_line.part_id and serial_number=v_serial) then raise exception 'Serial number already exists'; end if;
  insert into public.part_units(part_id,serial_number,barcode_value,depot_id)
  values(v_line.part_id,v_serial,case when lower(v_serial)='sin número de serie' then 'NS-'||v_line.part_id::text else 'SN-'||gen_random_uuid()::text end,v_central);
 end loop;
 for v_req in
  select l.id,l.quantity,l.fulfilled_quantity,r.submitted_at,r.request_number
  from public.stock_request_lines l join public.stock_requests r on r.id=l.request_id
  where l.part_id=v_line.part_id and l.approved_at is not null and r.status in ('pending','partially_fulfilled')
  order by r.submitted_at,r.request_number,l.id for update of l skip locked
 loop
  select greatest(0,v_req.quantity-v_req.fulfilled_quantity-(select count(*) from public.part_units where reserved_for_request_line=v_req.id)) into v_need_qty;
  if v_need_qty>0 then
   with candidates as (
    select id from public.part_units where part_id=v_line.part_id and depot_id=v_central
      and reserved_for_request_line is null and reserved_for_operation is null
    order by created_at,id limit v_need_qty for update skip locked
   )
   update public.part_units u set reserved_for_request_line=v_req.id from candidates c where u.id=c.id;
  end if;
 end loop;

 v_to_cover:=p_quantity;
 for v_need_row in select id,quantity from public.purchase_replenishment_needs
  where part_id=v_line.part_id and status='open' and quantity>0 order by created_at,id for update
 loop
  exit when v_to_cover<=0;
  v_cover:=least(v_to_cover,v_need_row.quantity);
  update public.purchase_replenishment_needs set quantity=quantity-v_cover,
   status=case when quantity-v_cover=0 then 'fulfilled' else 'open' end where id=v_need_row.id;
  v_to_cover:=v_to_cover-v_cover;
 end loop; insert into public.supplier_payables(receipt_line_id,provider_id,amount) values(v_rl,v_order.provider_id,v_line.unit_cost*p_quantity);
 update public.supplier_orders o set status=case when exists(
  select 1 from public.supplier_order_lines ol where ol.order_id=o.id and ol.quantity>coalesce((select sum(rl.quantity) from public.supplier_receipt_lines rl where rl.order_line_id=ol.id),0)
 ) then 'partially_received' else 'received' end where o.id=v_order.id;
 insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
 values(v_actor,'supplier_order.received','supplier_receipts',v_receipt,jsonb_build_object('order_id',v_order.id,'quantity',p_quantity));
 return v_receipt;
end $$;

create or replace function public.record_supplier_payment(p_payable_id uuid,p_amount numeric,p_method public.supplier_payment_method,p_reference_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=(select auth.uid()); v_p public.supplier_payables%rowtype; v_id uuid;
begin
 if not public.is_app_user_active() or not public.is_central_stock_responsible() then raise exception 'Central responsible required'; end if;
 if p_amount is null or p_amount<=0 or p_method is null or length(coalesce(p_reference_note,''))>500 then raise exception 'Invalid payment'; end if;
 select * into v_p from public.supplier_payables where id=p_payable_id for update;
 if not found or p_amount>v_p.amount-v_p.paid_amount then raise exception 'Payment exceeds outstanding balance'; end if;
 insert into public.supplier_payments(payable_id,amount,method,reference_note,recorded_by)
 values(v_p.id,p_amount,p_method,nullif(trim(p_reference_note),''),v_actor) returning id into v_id;
 update public.supplier_payables set paid_amount=paid_amount+p_amount where id=v_p.id;
 insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
 values(v_actor,'supplier_payment.recorded','supplier_payments',v_id,jsonb_build_object('payable_id',v_p.id,'amount',p_amount,'method',p_method));
 return v_id;
end $$;

revoke all on function public.is_central_stock_responsible() from public,anon;
grant execute on function public.is_central_stock_responsible() to authenticated;
revoke all on function public.create_supplier_quote_request(uuid),public.record_supplier_quote(uuid,date,numeric,text),public.create_supplier_order(jsonb),public.admin_approve_supplier_order(uuid),public.receive_supplier_order_line(uuid,integer,jsonb),public.record_supplier_payment(uuid,numeric,public.supplier_payment_method,text) from public,anon;
grant execute on function public.create_supplier_quote_request(uuid),public.record_supplier_quote(uuid,date,numeric,text),public.create_supplier_order(jsonb),public.admin_approve_supplier_order(uuid),public.receive_supplier_order_line(uuid,integer,jsonb),public.record_supplier_payment(uuid,numeric,public.supplier_payment_method,text) to authenticated;
commit;
