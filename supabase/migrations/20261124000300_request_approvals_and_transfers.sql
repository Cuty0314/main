begin;

alter table public.stock_request_lines
  add column approved_by uuid references public.profiles(user_id) on delete set null,
  add column approved_at timestamptz;
alter table public.part_units
  add column reserved_for_request_line uuid references public.stock_request_lines(id) on delete restrict,
  add column reserved_for_operation uuid references public.inventory_operations(id) on delete restrict;
alter table public.inventory_operations
  add column administrator_approved_by uuid references public.profiles(user_id) on delete set null,
  add column administrator_approved_at timestamptz;
alter table public.purchase_replenishment_needs drop constraint purchase_replenishment_needs_quantity_check;
alter table public.purchase_replenishment_needs add constraint purchase_replenishment_needs_quantity_check check (quantity >= 0);
drop policy requests_select_visible on public.stock_requests;
create policy requests_select_visible on public.stock_requests for select to authenticated using (
  requested_by=(select auth.uid()) or (select public.has_app_role('admin'))
  or exists(select 1 from public.depot_responsibles dr where dr.depot_id=destination_depot_id and dr.user_id=(select auth.uid()))
  or exists(select 1 from public.depot_responsibles dr join public.depots d on d.id=dr.depot_id where dr.user_id=(select auth.uid()) and d.kind='central')
);
drop policy request_lines_select_visible on public.stock_request_lines;
create policy request_lines_select_visible on public.stock_request_lines for select to authenticated using (
  exists(select 1 from public.stock_requests r where r.id=request_id and (
    r.requested_by=(select auth.uid()) or (select public.has_app_role('admin'))
    or exists(select 1 from public.depot_responsibles dr where dr.depot_id=r.destination_depot_id and dr.user_id=(select auth.uid()))
    or exists(select 1 from public.depot_responsibles dr join public.depots d on d.id=dr.depot_id where dr.user_id=(select auth.uid()) and d.kind='central')
  ))
);
create index part_units_request_reservation_idx on public.part_units(reserved_for_request_line) where reserved_for_request_line is not null;
create index part_units_operation_reservation_idx on public.part_units(reserved_for_operation) where reserved_for_operation is not null;

create or replace function public.approve_stock_request_line(p_request_line_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_line public.stock_request_lines%rowtype;
  v_request public.stock_requests%rowtype;
  v_central uuid;
  v_total_central integer;
  v_reserved integer;
  v_after integer;
  v_remaining integer;
  v_purchase integer;
begin
  if not public.is_app_user_active() or not (select public.has_app_role('admin')) then raise exception 'Administrator authorization required'; end if;
  select * into v_line from public.stock_request_lines where id = p_request_line_id for update;
  if not found then raise exception 'Request line not found'; end if;
  select * into v_request from public.stock_requests where id = v_line.request_id for update;
  if v_request.status not in ('pending','partially_fulfilled') then raise exception 'Request is not open'; end if;
  if v_line.approved_at is not null then raise exception 'Request line is already approved'; end if;
  if exists (
    select 1 from public.stock_request_lines older
    join public.stock_requests r on r.id = older.request_id
    where older.part_id = v_line.part_id and r.status in ('pending','partially_fulfilled')
      and (r.submitted_at,r.request_number,older.id) < (v_request.submitted_at,v_request.request_number,v_line.id)
  ) then raise exception 'FIFO: approve the oldest request for this part first'; end if;
  select id into v_central from public.depots where kind = 'central';
  select count(*) into v_total_central from public.part_units where part_id = v_line.part_id and depot_id = v_central;
  with candidates as (
    select id from public.part_units
    where part_id = v_line.part_id and depot_id = v_central and reserved_for_request_line is null and reserved_for_operation is null
    order by created_at,id limit greatest(0,v_line.quantity-v_line.fulfilled_quantity) for update skip locked
  )
  update public.part_units u set reserved_for_request_line = p_request_line_id from candidates c where u.id = c.id;
  get diagnostics v_reserved = row_count;
  select count(*) into v_reserved from public.part_units where reserved_for_request_line = p_request_line_id;
  v_after := greatest(0,v_total_central-v_reserved);
  v_remaining := greatest(0,v_line.quantity-v_line.fulfilled_quantity-v_reserved);
  v_purchase := v_remaining + greatest(0,3-v_after);
  insert into public.purchase_replenishment_needs(request_line_id,part_id,central_depot_id,quantity,status)
    values (p_request_line_id,v_line.part_id,v_central,v_purchase,case when v_purchase=0 then 'fulfilled' else 'open' end)
    on conflict (request_line_id) do update set quantity = excluded.quantity,status = excluded.status;
  update public.stock_request_lines set approved_by = v_actor,approved_at = now() where id = p_request_line_id;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
    values (v_actor,'stock_request.approved','stock_request_lines',p_request_line_id,jsonb_build_object('reserved_central_units',v_reserved,'purchase_need_before_secondary_transfers',v_purchase));
  return jsonb_build_object('reserved_central_units',v_reserved,'remaining_quantity',v_remaining,'purchase_need',v_purchase);
end;
$$;

create or replace function public.record_request_dispatch(p_request_line_id uuid,p_quantity integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid()); v_central uuid; v_destination uuid; v_line public.stock_request_lines%rowtype; v_op uuid; v_reserved integer; v_kind public.inventory_operation_kind;
begin
  if not public.is_app_user_active() or not (select public.has_app_role('stock_responsible')) then raise exception 'Stock responsible authorization required'; end if;
  select id into v_central from public.depots where kind='central';
  if not exists(select 1 from public.depot_responsibles where user_id=v_actor and depot_id=v_central) then raise exception 'Central depot responsible required'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'Quantity must be a positive integer'; end if;
  select l.* into v_line from public.stock_request_lines l where l.id=p_request_line_id for update;
  if not found or v_line.approved_at is null then raise exception 'Request line must be approved first'; end if;
  select destination_depot_id into v_destination from public.stock_requests where id=v_line.request_id;
  select count(*) into v_reserved from public.part_units where reserved_for_request_line=p_request_line_id and depot_id=v_central and reserved_for_operation is null;
  if p_quantity > v_reserved then raise exception 'Dispatch exceeds units reserved for this request'; end if;
  v_kind := case when v_destination=v_central then 'extraction'::public.inventory_operation_kind else 'transfer'::public.inventory_operation_kind end;
  insert into public.inventory_operations(kind,part_id,source_depot_id,destination_depot_id,request_line_id,quantity,created_by,responsible_approved_by,responsible_approved_at,notes)
    values(v_kind,v_line.part_id,v_central,case when v_kind='transfer' then v_destination else null end,p_request_line_id,p_quantity,v_actor,v_actor,now(),'Entrega de solicitud desde depósito central') returning id into v_op;
  with candidates as (
    select id from public.part_units where reserved_for_request_line=p_request_line_id and depot_id=v_central and reserved_for_operation is null
    order by created_at,id limit p_quantity for update skip locked
  )
  update public.part_units u set reserved_for_operation=v_op from candidates c where u.id=c.id;
  insert into public.inventory_operation_units(operation_id,unit_id) select v_op,id from public.part_units where reserved_for_operation=v_op;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
    values(v_actor,'stock_request.dispatch_recorded','inventory_operations',v_op,jsonb_build_object('request_line_id',p_request_line_id,'quantity',p_quantity,'destination_depot_id',v_destination));
  return v_op;
end;
$$;

create or replace function public.record_stock_extraction(p_part_id uuid,p_quantity integer,p_notes text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := (select auth.uid()); v_depot uuid; v_op uuid; v_count integer;
begin
  if not public.is_app_user_active() or not (select public.has_app_role('stock_responsible')) then raise exception 'Stock responsible authorization required'; end if;
  select depot_id into v_depot from public.depot_responsibles where user_id=v_actor;
  if v_depot is null then raise exception 'Assigned depot responsible required'; end if;
  if p_quantity is null or p_quantity<1 then raise exception 'Quantity must be a positive integer'; end if;
  insert into public.inventory_operations(kind,part_id,source_depot_id,quantity,created_by,responsible_approved_by,responsible_approved_at,notes)
    values('extraction',p_part_id,v_depot,p_quantity,v_actor,v_actor,now(),p_notes) returning id into v_op;
  with candidates as (
    select id from public.part_units where part_id=p_part_id and depot_id=v_depot and reserved_for_request_line is null and reserved_for_operation is null
    order by created_at,id limit p_quantity for update skip locked
  )
  update public.part_units u set reserved_for_operation=v_op from candidates c where u.id=c.id;
  get diagnostics v_count=row_count;
  if v_count<>p_quantity then raise exception 'Insufficient available units for extraction'; end if;
  insert into public.inventory_operation_units(operation_id,unit_id) select v_op,id from public.part_units where reserved_for_operation=v_op;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
    values(v_actor,'inventory.extraction_recorded','inventory_operations',v_op,jsonb_build_object('part_id',p_part_id,'depot_id',v_depot,'quantity',p_quantity));
  return v_op;
end;
$$;
create or replace function public.create_request_transfer(p_request_line_id uuid,p_source_depot_id uuid,p_quantity integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid()); v_central uuid; v_line public.stock_request_lines%rowtype; v_op uuid; v_reserved integer; v_pending integer;
begin
  if not public.is_app_user_active() or not (select public.has_app_role('stock_responsible')) then raise exception 'Stock responsible authorization required'; end if;
  select id into v_central from public.depots where kind='central';
  if not exists(select 1 from public.depot_responsibles where user_id=v_actor and depot_id=v_central) then raise exception 'Central depot responsible required'; end if;
  if not exists(select 1 from public.depots where id=p_source_depot_id and kind='secondary') then raise exception 'Transfer source must be a secondary depot'; end if;
  if not exists(select 1 from public.part_units where part_id=(select part_id from public.stock_request_lines where id=p_request_line_id) and depot_id=p_source_depot_id and reserved_for_request_line is null and reserved_for_operation is null) then raise exception 'The selected secondary depot has no available units'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'Quantity must be a positive integer'; end if;
  select * into v_line from public.stock_request_lines where id=p_request_line_id for update;
  if not found or v_line.approved_at is null then raise exception 'Request line must be approved first'; end if;
  select count(*) into v_reserved from public.part_units where reserved_for_request_line=p_request_line_id;
  select coalesce(sum(quantity),0)::integer into v_pending from public.inventory_operations where request_line_id=p_request_line_id and kind='transfer' and status='pending_approval';
  if p_quantity > greatest(0,v_line.quantity-v_line.fulfilled_quantity-v_reserved-v_pending) then raise exception 'Transfer exceeds the unfilled request quantity'; end if;
  insert into public.inventory_operations(kind,part_id,source_depot_id,destination_depot_id,request_line_id,quantity,created_by,notes)
    values('transfer',v_line.part_id,p_source_depot_id,v_central,p_request_line_id,p_quantity,v_actor,'Transfer secundaria solicitada para solicitud FIFO') returning id into v_op;
  update public.purchase_replenishment_needs set quantity=greatest(0,quantity-p_quantity),status=case when quantity<=p_quantity then 'fulfilled' else 'open' end where request_line_id=p_request_line_id;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
    values(v_actor,'inventory.transfer_requested','inventory_operations',v_op,jsonb_build_object('request_line_id',p_request_line_id,'source_depot_id',p_source_depot_id,'quantity',p_quantity));
  return v_op;
end;
$$;

create or replace function public.complete_approved_inventory_operation(p_operation_id uuid,p_actor uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_op public.inventory_operations%rowtype; v_count integer; v_line public.stock_request_lines%rowtype;
begin
  select * into v_op from public.inventory_operations where id=p_operation_id for update;
  if v_op.administrator_approved_at is null or v_op.responsible_approved_at is null then return; end if;
  select count(*) into v_count from public.inventory_operation_units where operation_id=p_operation_id;
  if v_count <> v_op.quantity then raise exception 'Reserved unit count does not match operation quantity'; end if;
  if v_op.kind='transfer' and exists(select 1 from public.depots where id=v_op.source_depot_id and kind='central') then
    update public.part_units u set depot_id=v_op.destination_depot_id,reserved_for_operation=null,reserved_for_request_line=null
      from public.inventory_operation_units ou where ou.operation_id=p_operation_id and ou.unit_id=u.id and u.reserved_for_operation=p_operation_id and u.reserved_for_request_line=v_op.request_line_id and u.depot_id=v_op.source_depot_id;
  elsif v_op.kind='transfer' then
    update public.part_units u set depot_id=v_op.destination_depot_id,reserved_for_operation=null,reserved_for_request_line=v_op.request_line_id
      from public.inventory_operation_units ou where ou.operation_id=p_operation_id and ou.unit_id=u.id and u.reserved_for_operation=p_operation_id and u.depot_id=v_op.source_depot_id;
  elsif v_op.kind='extraction' then
    update public.part_units u set depot_id=null,reserved_for_request_line=null,reserved_for_operation=null
      from public.inventory_operation_units ou where ou.operation_id=p_operation_id and ou.unit_id=u.id and u.reserved_for_operation=p_operation_id and u.depot_id=v_op.source_depot_id;
  else
    raise exception 'This operation type cannot be finalized by this workflow';
  end if;

  if v_op.request_line_id is not null and (v_op.kind='extraction' or (v_op.kind='transfer' and exists(select 1 from public.depots where id=v_op.source_depot_id and kind='central'))) then
    update public.stock_request_lines set fulfilled_quantity=fulfilled_quantity+v_op.quantity where id=v_op.request_line_id returning * into v_line;
    if v_line.fulfilled_quantity=v_line.quantity then
      update public.stock_requests set status='fulfilled',fulfilled_at=now() where id=v_line.request_id;
      update public.purchase_replenishment_needs set status='fulfilled',quantity=0 where request_line_id=v_op.request_line_id and quantity=0;
    else
      update public.stock_requests set status='partially_fulfilled' where id=v_line.request_id;
    end if;
  end if;
  update public.inventory_operations set status='approved',approved_by=p_actor,approved_at=now() where id=p_operation_id;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details)
    values(p_actor,'inventory_operation.approved','inventory_operations',p_operation_id,jsonb_build_object('kind',v_op.kind,'quantity',v_op.quantity,'request_line_id',v_op.request_line_id));
end;
$$;
create or replace function public.responsible_approve_inventory_operation(p_operation_id uuid,p_accept boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid()); v_op public.inventory_operations%rowtype; v_assigned uuid; v_count integer; v_admin_actor uuid;
begin
  if not public.is_app_user_active() or not (select public.has_app_role('stock_responsible')) then raise exception 'Stock responsible authorization required'; end if;
  select * into v_op from public.inventory_operations where id=p_operation_id for update;
  if not found or v_op.status<>'pending_approval' then raise exception 'Operation is not awaiting approval'; end if;
  select depot_id into v_assigned from public.depot_responsibles where user_id=v_actor;
  if v_op.kind<>'transfer' or v_assigned is distinct from v_op.source_depot_id then raise exception 'Only the source depot responsible can approve this transfer'; end if;
  if not p_accept then
    update public.inventory_operations set status='rejected' where id=p_operation_id;
    update public.purchase_replenishment_needs set quantity=quantity+v_op.quantity,status='open' where request_line_id=v_op.request_line_id;
    insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details) values(v_actor,'inventory_operation.rejected_by_responsible','inventory_operations',p_operation_id,'{}'::jsonb);
    return jsonb_build_object('status','rejected');
  end if;
  if v_op.responsible_approved_at is not null then raise exception 'Source responsible already approved this transfer'; end if;
  with candidates as (
    select id from public.part_units where part_id=v_op.part_id and depot_id=v_op.source_depot_id and reserved_for_request_line is null and reserved_for_operation is null
    order by created_at,id for update skip locked limit v_op.quantity
  )
  update public.part_units u set reserved_for_operation=p_operation_id from candidates c where u.id=c.id;
  get diagnostics v_count = row_count;
  if v_count<>v_op.quantity then raise exception 'The source depot no longer has the requested available quantity'; end if;
  insert into public.inventory_operation_units(operation_id,unit_id) select p_operation_id,id from public.part_units where reserved_for_operation=p_operation_id;
  update public.inventory_operations set responsible_approved_by=v_actor,responsible_approved_at=now() where id=p_operation_id;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details) values(v_actor,'inventory_operation.responsible_approved','inventory_operations',p_operation_id,jsonb_build_object('quantity',v_op.quantity));
  select administrator_approved_by into v_admin_actor from public.inventory_operations where id=p_operation_id;
  if v_admin_actor is not null then perform public.complete_approved_inventory_operation(p_operation_id,v_admin_actor); end if;
  return jsonb_build_object('status',case when v_admin_actor is null then 'awaiting_admin' else 'approved' end);
end;
$$;

create or replace function public.admin_approve_inventory_operation(p_operation_id uuid,p_accept boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := (select auth.uid()); v_op public.inventory_operations%rowtype;
begin
  if not public.is_app_user_active() or not (select public.has_app_role('admin')) then raise exception 'Administrator authorization required'; end if;
  select * into v_op from public.inventory_operations where id=p_operation_id for update;
  if not found or v_op.status<>'pending_approval' then raise exception 'Operation is not awaiting approval'; end if;
  if not p_accept then
    update public.inventory_operations set status='rejected' where id=p_operation_id;
    update public.part_units set reserved_for_operation=null where reserved_for_operation=p_operation_id;
    if v_op.kind='transfer' then update public.purchase_replenishment_needs set quantity=quantity+v_op.quantity,status='open' where request_line_id=v_op.request_line_id; end if;
    insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details) values(v_actor,'inventory_operation.rejected_by_admin','inventory_operations',p_operation_id,'{}'::jsonb);
    return jsonb_build_object('status','rejected');
  end if;
  update public.inventory_operations set administrator_approved_by=v_actor,administrator_approved_at=now() where id=p_operation_id;
  insert into public.inventory_audit_events(actor_user_id,event_type,entity_table,entity_id,details) values(v_actor,'inventory_operation.admin_approved','inventory_operations',p_operation_id,jsonb_build_object('kind',v_op.kind));
  if v_op.responsible_approved_at is not null then
    perform public.complete_approved_inventory_operation(p_operation_id,v_actor);
    return jsonb_build_object('status','approved');
  end if;
  return jsonb_build_object('status','awaiting_source_responsible');
end;
$$;

revoke all on function public.create_inventory_operation(public.inventory_operation_kind,uuid,uuid,uuid,integer,text) from authenticated;
revoke all on function public.approve_stock_request_line(uuid) from public,anon;
grant execute on function public.approve_stock_request_line(uuid) to authenticated;
revoke all on function public.record_request_dispatch(uuid,integer) from public,anon;
grant execute on function public.record_request_dispatch(uuid,integer) to authenticated;
revoke all on function public.record_stock_extraction(uuid,integer,text) from public,anon;
grant execute on function public.record_stock_extraction(uuid,integer,text) to authenticated;
revoke all on function public.create_request_transfer(uuid,uuid,integer) from public,anon;
grant execute on function public.create_request_transfer(uuid,uuid,integer) to authenticated;
revoke all on function public.responsible_approve_inventory_operation(uuid,boolean) from public,anon;
grant execute on function public.responsible_approve_inventory_operation(uuid,boolean) to authenticated;
revoke all on function public.admin_approve_inventory_operation(uuid,boolean) from public,anon;
grant execute on function public.admin_approve_inventory_operation(uuid,boolean) to authenticated;
revoke all on function public.complete_approved_inventory_operation(uuid,uuid) from public,anon,authenticated;
grant execute on function public.complete_approved_inventory_operation(uuid,uuid) to service_role;

create or replace function public.get_central_reorder_alerts()
returns table(part_id uuid,manufacturer_code text,internal_code text,description text,available_after_pending bigint,reference_cost numeric)
language sql stable security definer set search_path = '' as $$
  with central as (select id from public.depots where kind='central'),
  on_hand as (select u.part_id,count(*)::bigint as qty from public.part_units u join central c on c.id=u.depot_id where u.reserved_for_request_line is null and u.reserved_for_operation is null group by u.part_id),
  held as (select u.reserved_for_request_line as line_id,count(*)::bigint as qty from public.part_units u where u.reserved_for_request_line is not null group by u.reserved_for_request_line),
  demand as (select l.part_id,sum(greatest(0,l.quantity-l.fulfilled_quantity-coalesce(h.qty,0)))::bigint as qty from public.stock_request_lines l join public.stock_requests r on r.id=l.request_id left join held h on h.line_id=l.id where r.status in ('pending','partially_fulfilled') group by l.part_id)
  select p.id,p.manufacturer_code,p.internal_code,p.description,coalesce(o.qty,0)-coalesce(d.qty,0),p.reference_cost
  from public.parts p left join on_hand o on o.part_id=p.id left join demand d on d.part_id=p.id
  where public.is_app_user_active() and coalesce(o.qty,0)-coalesce(d.qty,0)<3;
$$;
commit;
