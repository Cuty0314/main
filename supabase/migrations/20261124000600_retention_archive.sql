begin;

create schema if not exists archive;
revoke all on schema archive from public,anon,authenticated;

create table archive.records (
 source_date date not null,
 archived_at timestamptz not null default now(),
 source_table text not null check(length(source_table)>0),
 source_id text not null check(length(source_id)>0),
 owner_user_id uuid,
 depot_ids uuid[] not null default '{}',
 search_text text not null default '',
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 primary key(source_date,source_table,source_id)
) partition by range(source_date);
alter table archive.records enable row level security;
revoke all on archive.records from public,anon,authenticated,service_role;

create or replace function archive.ensure_year_partition(p_year integer)
returns void language plpgsql security definer set search_path='' as $$
declare v_name text;
begin
 if p_year<1 or p_year>9998 then raise exception 'Archive year out of range'; end if;
 v_name:='records_y'||p_year::text;
 execute format('create table if not exists archive.%I partition of archive.records for values from (%L) to (%L)',
   v_name,make_date(p_year,1,1),make_date(p_year+1,1,1));
end $$;

do $$
declare v_year integer:=2000; v_last integer:=extract(year from current_date)::integer+2;
begin
 while v_year<=v_last loop
  perform archive.ensure_year_partition(v_year);
  v_year:=v_year+1;
 end loop;
end $$;

create index archive_records_source_idx on archive.records(source_table,source_id);
create index archive_records_owner_idx on archive.records(owner_user_id,source_date desc);
create index archive_records_date_idx on archive.records(source_date desc);

create or replace function archive.store_record(
 p_source_table text,p_source_id text,p_source_time timestamptz,p_owner uuid,p_depot_ids uuid[],p_payload jsonb
)
returns void language plpgsql security definer set search_path='' as $$
declare v_search text:=coalesce(p_payload::text,'');
begin
 if p_payload ? 'part_id' then
  select v_search||' '||p.internal_code||' '||p.manufacturer_code||' '||p.description
   into v_search from public.parts p where p.id=(p_payload->>'part_id')::uuid;
 end if;
 if p_payload ? 'provider_id' then
  select v_search||' '||pr.name||' '||pr.cuit
   into v_search from public.providers pr where pr.id=(p_payload->>'provider_id')::uuid;
 end if;
 insert into archive.records(source_date,source_table,source_id,owner_user_id,depot_ids,search_text,payload)
 values((p_source_time at time zone 'America/Argentina/Buenos_Aires')::date,p_source_table,p_source_id,p_owner,coalesce(p_depot_ids,'{}'),coalesce(v_search,p_payload::text),p_payload)
 on conflict(source_date,source_table,source_id) do nothing;
end $$;
create or replace function archive.process_closed_records(p_batch_size integer default 1000)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_cutoff timestamptz:=now()-interval '5 years';
 v_item record;
 v_request record;
 v_line record;
 v_operation record;
 v_link record;
 v_need record;
 v_order record;
 v_order_line record;
 v_receipt record;
 v_receipt_line record;
 v_payable record;
 v_payment record;
 v_central uuid;
 v_events integer:=0;
 v_costs integer:=0;
 v_quotes integer:=0;
 v_orders integer:=0;
 v_requests integer:=0;
 v_operations integer:=0;
 v_units integer:=0;
begin
 if p_batch_size is null or p_batch_size<1 or p_batch_size>5000 then raise exception 'Batch size must be between 1 and 5000'; end if;
 perform archive.ensure_year_partition(extract(year from current_date)::integer+2);
 select id into v_central from public.depots where kind='central';

 for v_item in select * from public.audit_events where created_at<v_cutoff order by created_at,id limit p_batch_size for update skip locked loop
  perform archive.store_record('audit_events',v_item.id::text,v_item.created_at,v_item.actor_user_id,'{}',to_jsonb(v_item));
  delete from public.audit_events where id=v_item.id; v_events:=v_events+1;
 end loop;
 for v_item in select * from public.inventory_audit_events where created_at<v_cutoff order by created_at,id limit p_batch_size for update skip locked loop
  perform archive.store_record('inventory_audit_events',v_item.id::text,v_item.created_at,v_item.actor_user_id,'{}',to_jsonb(v_item));
  delete from public.inventory_audit_events where id=v_item.id; v_events:=v_events+1;
 end loop;

 for v_item in select * from public.part_cost_history where recorded_at<v_cutoff order by recorded_at,id limit p_batch_size for update skip locked loop
  perform archive.store_record('part_cost_history',v_item.id::text,v_item.recorded_at,v_item.recorded_by,'{}',to_jsonb(v_item));
  delete from public.part_cost_history where id=v_item.id; v_costs:=v_costs+1;
 end loop;

 for v_item in
  select q.* from public.supplier_quote_requests q
  where q.status='quoted' and q.requested_at<v_cutoff
    and not exists(select 1 from public.supplier_quotes sq where sq.quote_request_id=q.id and sq.recorded_at>=v_cutoff)
  order by q.requested_at,q.id limit p_batch_size for update skip locked
 loop
  for v_link in select * from public.supplier_quotes where quote_request_id=v_item.id order by recorded_at,id for update loop
   perform archive.store_record('supplier_quotes',v_link.id::text,v_link.recorded_at,v_link.recorded_by,array[v_central],to_jsonb(v_link));
   delete from public.supplier_quotes where id=v_link.id;
  end loop;
  perform archive.store_record('supplier_quote_requests',v_item.id::text,v_item.requested_at,v_item.requested_by,array[v_central],to_jsonb(v_item));
  delete from public.supplier_quote_requests where id=v_item.id; v_quotes:=v_quotes+1;
 end loop;

 for v_order in
  select o.* from public.supplier_orders o
  where o.status in ('received','rejected') and o.created_at<v_cutoff
    and not exists(
      select 1 from public.supplier_receipts r
      where r.order_id=o.id and r.received_at>=v_cutoff
    )
    and not exists(
      select 1 from public.supplier_receipts r
      join public.supplier_receipt_lines rl on rl.receipt_id=r.id
      join public.supplier_payables ap on ap.receipt_line_id=rl.id
      where r.order_id=o.id and (ap.created_at>=v_cutoff or ap.paid_amount<ap.amount
        or exists(select 1 from public.supplier_payments sp where sp.payable_id=ap.id and sp.paid_at>=v_cutoff))
    )
  order by o.created_at,o.id limit p_batch_size for update skip locked
 loop
  for v_order_line in select * from public.supplier_order_lines where order_id=v_order.id order by id for update loop
   for v_receipt_line in
    select rl.*,r.received_at,r.id as parent_receipt_id
    from public.supplier_receipt_lines rl join public.supplier_receipts r on r.id=rl.receipt_id
    where rl.order_line_id=v_order_line.id order by r.received_at,rl.id for update of rl
   loop
    for v_payable in select * from public.supplier_payables where receipt_line_id=v_receipt_line.id for update loop
     for v_payment in select * from public.supplier_payments where payable_id=v_payable.id order by paid_at,id for update loop
      perform archive.store_record('supplier_payments',v_payment.id::text,v_payment.paid_at,v_payment.recorded_by,array[v_central],to_jsonb(v_payment));
      delete from public.supplier_payments where id=v_payment.id;
     end loop;
     perform archive.store_record('supplier_payables',v_payable.id::text,v_payable.created_at,null,array[v_central],to_jsonb(v_payable));
     delete from public.supplier_payables where id=v_payable.id;
    end loop;
    perform archive.store_record('supplier_receipt_lines',v_receipt_line.id::text,v_receipt_line.received_at,null,array[v_central],to_jsonb(v_receipt_line)-'received_at'-'parent_receipt_id');
    delete from public.supplier_receipt_lines where id=v_receipt_line.id;
   end loop;
   perform archive.store_record('supplier_order_lines',v_order_line.id::text,v_order.created_at,null,array[v_central],to_jsonb(v_order_line));
   delete from public.supplier_order_lines where id=v_order_line.id;
  end loop;
  for v_receipt in select * from public.supplier_receipts where order_id=v_order.id order by received_at,id for update loop
   perform archive.store_record('supplier_receipts',v_receipt.id::text,v_receipt.received_at,v_receipt.received_by,array[v_central],to_jsonb(v_receipt));
   delete from public.supplier_receipts where id=v_receipt.id;
  end loop;
  perform archive.store_record('supplier_orders',v_order.id::text,v_order.created_at,v_order.created_by,array[v_central],to_jsonb(v_order));
  delete from public.supplier_orders where id=v_order.id; v_orders:=v_orders+1;
 end loop;

 for v_request in
  select r.* from public.stock_requests r
  where r.status in ('fulfilled','cancelled') and r.submitted_at<v_cutoff
    and (r.status<>'fulfilled' or r.fulfilled_at<v_cutoff)
    and not exists(
      select 1 from public.stock_request_lines l
      where l.request_id=r.id and (
       (l.approved_at is not null and l.approved_at>=v_cutoff)
       or exists(select 1 from public.purchase_replenishment_needs n where n.request_line_id=l.id and (n.created_at>=v_cutoff or n.status<>'fulfilled'))
       or exists(select 1 from public.part_units u where u.reserved_for_request_line=l.id)
       or exists(select 1 from public.inventory_operations op where op.request_line_id=l.id
         and (op.created_at>=v_cutoff or op.status not in ('approved','rejected')))
      )
    )
  order by r.submitted_at,r.request_number limit p_batch_size for update skip locked
 loop
  for v_line in select * from public.stock_request_lines where request_id=v_request.id order by id for update loop
   for v_operation in select * from public.inventory_operations where request_line_id=v_line.id order by created_at,id for update loop
    for v_link in select * from public.inventory_operation_units where operation_id=v_operation.id order by unit_id for update loop
     perform archive.store_record('inventory_operation_units',v_link.operation_id::text||':'||v_link.unit_id::text,v_operation.created_at,v_operation.created_by,array_remove(array[v_operation.source_depot_id,v_operation.destination_depot_id],null),to_jsonb(v_link));
     delete from public.inventory_operation_units where operation_id=v_link.operation_id and unit_id=v_link.unit_id;
    end loop;
    perform archive.store_record('inventory_operations',v_operation.id::text,v_operation.created_at,v_operation.created_by,array_remove(array[v_operation.source_depot_id,v_operation.destination_depot_id],null),to_jsonb(v_operation));
    delete from public.inventory_operations where id=v_operation.id; v_operations:=v_operations+1;
   end loop;
   for v_need in select * from public.purchase_replenishment_needs where request_line_id=v_line.id for update loop
    perform archive.store_record('purchase_replenishment_needs',v_need.id::text,v_need.created_at,null,array[v_need.central_depot_id],to_jsonb(v_need));
    delete from public.purchase_replenishment_needs where id=v_need.id;
   end loop;
   perform archive.store_record('stock_request_lines',v_line.id::text,v_request.submitted_at,v_request.requested_by,array[v_request.destination_depot_id],to_jsonb(v_line));
   delete from public.stock_request_lines where id=v_line.id;
  end loop;
  perform archive.store_record('stock_requests',v_request.id::text,v_request.submitted_at,v_request.requested_by,array[v_central,v_request.destination_depot_id],to_jsonb(v_request));
  delete from public.stock_requests where id=v_request.id; v_requests:=v_requests+1;
 end loop;

 for v_operation in
  select * from public.inventory_operations
  where request_line_id is null and created_at<v_cutoff and status in ('approved','rejected')
  order by created_at,id limit p_batch_size for update skip locked
 loop
  for v_link in select * from public.inventory_operation_units where operation_id=v_operation.id order by unit_id for update loop
   perform archive.store_record('inventory_operation_units',v_link.operation_id::text||':'||v_link.unit_id::text,v_operation.created_at,v_operation.created_by,array_remove(array[v_operation.source_depot_id,v_operation.destination_depot_id],null),to_jsonb(v_link));
   delete from public.inventory_operation_units where operation_id=v_link.operation_id and unit_id=v_link.unit_id;
  end loop;
  perform archive.store_record('inventory_operations',v_operation.id::text,v_operation.created_at,v_operation.created_by,array_remove(array[v_operation.source_depot_id,v_operation.destination_depot_id],null),to_jsonb(v_operation));
  delete from public.inventory_operations where id=v_operation.id; v_operations:=v_operations+1;
 end loop;

 for v_item in
  select u.* from public.part_units u
  where u.created_at<v_cutoff and u.depot_id is null
    and u.reserved_for_request_line is null and u.reserved_for_operation is null
    and not exists(select 1 from public.inventory_operation_units ou where ou.unit_id=u.id)
  order by u.created_at,u.id limit p_batch_size for update skip locked
 loop
  perform archive.store_record('part_units',v_item.id::text,v_item.created_at,null,'{}',to_jsonb(v_item));
  delete from public.part_units where id=v_item.id; v_units:=v_units+1;
 end loop;

 return jsonb_build_object('cutoff',v_cutoff,'audit_records',v_events,'cost_records',v_costs,
   'quote_requests',v_quotes,'supplier_orders',v_orders,'stock_requests',v_requests,
   'inventory_operations',v_operations,'retired_units',v_units);
end $$;

create or replace function public.search_archive_records(
 p_from date,p_to date,p_source_table text default null,p_search text default null,p_limit integer default 100,p_offset integer default 0
)
returns table(source_date date,archived_at timestamptz,source_table text,source_id text,payload jsonb,total_count bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_app_user_active() or not (select public.has_app_role('admin')) then raise exception 'Administrator authorization required'; end if;
 if p_from is null or p_to is null or p_from>p_to or p_to>(now() at time zone 'America/Argentina/Buenos_Aires')::date then raise exception 'Invalid archive date range'; end if;
 if p_limit is null or p_limit<1 or p_limit>100 or p_offset is null or p_offset<0 or p_offset>1000000 then raise exception 'Invalid archive pagination'; end if;
 if p_source_table is not null and length(p_source_table)>80 then raise exception 'Invalid archive source'; end if;
 if p_search is not null and length(p_search)>200 then raise exception 'Archive search text is too long'; end if;
 return query
 select a.source_date,a.archived_at,a.source_table,a.source_id,a.payload,count(*) over()
 from archive.records a
 where a.source_date between p_from and p_to
  and (p_source_table is null or a.source_table=p_source_table)
  and (nullif(trim(p_search),'') is null or a.source_id ilike '%'||p_search||'%' or a.search_text ilike '%'||p_search||'%' or a.payload::text ilike '%'||p_search||'%')
 order by a.source_date desc,a.archived_at desc,a.source_table,a.source_id
 limit p_limit offset p_offset;
end $$;

create extension if not exists pg_cron with schema pg_catalog;
do $$
begin
 if not exists(select 1 from cron.job where jobname='gmnoa-archive-closed-records') then
  perform cron.schedule('gmnoa-archive-closed-records','0 6 * * *','select archive.process_closed_records(1000);');
 end if;
end $$;

revoke all on function archive.ensure_year_partition(integer) from public,anon,authenticated,service_role;
revoke all on function archive.store_record(text,text,timestamptz,uuid,uuid[],jsonb) from public,anon,authenticated,service_role;
revoke all on function archive.process_closed_records(integer) from public,anon,authenticated,service_role;
grant execute on function archive.process_closed_records(integer) to postgres;
revoke all on function public.search_archive_records(date,date,text,text,integer,integer) from public,anon;
grant execute on function public.search_archive_records(date,date,text,text,integer,integer) to authenticated;

create or replace function public.get_consumption_report(p_from date,p_to date,p_depot_id uuid default null)
returns table(
 depot_id uuid,depot_name text,part_id uuid,internal_code text,manufacturer_code text,description text,
 consumed_quantity bigint,weighted_unit_cost numeric,total_value numeric
)
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=(select auth.uid()); v_assigned_depot uuid;
begin
 if not public.is_app_user_active() then raise exception 'Active application account required'; end if;
 if not (select public.has_app_role('admin')) and not (select public.has_app_role('stock_responsible')) then raise exception 'Report access required'; end if;
 if p_from is null or p_to is null or p_from>p_to or p_to>(now() at time zone 'America/Argentina/Buenos_Aires')::date then raise exception 'Invalid report date range'; end if;
 if not (select public.has_app_role('admin')) then
  select dr.depot_id into v_assigned_depot from public.depot_responsibles dr where dr.user_id=v_actor;
  if v_assigned_depot is null then raise exception 'Assigned depot required'; end if;
  if p_depot_id is not null and p_depot_id<>v_assigned_depot then raise exception 'Cannot report another depot'; end if;
 end if;
 if p_depot_id is not null and not exists(select 1 from public.depots where id=p_depot_id) then raise exception 'Depot not found'; end if;
 return query
 select d.id,d.name,p.id,p.internal_code,p.manufacturer_code,p.description,
   sum(o.quantity)::bigint,
   (sum(o.quantity*coalesce(cost.unit_cost,p.reference_cost))/nullif(sum(o.quantity),0))::numeric,
   sum(o.quantity*coalesce(cost.unit_cost,p.reference_cost))::numeric
 from public.inventory_operations o
 join public.depots d on d.id=o.source_depot_id
 join public.parts p on p.id=o.part_id
 left join lateral (
  select c.unit_cost from (
   select h.unit_cost,h.recorded_at,h.id as record_id from public.part_cost_history h
   where h.part_id=o.part_id and h.recorded_at<=o.approved_at
   union all
   select (ar.payload->>'unit_cost')::numeric,(ar.payload->>'recorded_at')::timestamptz,ar.source_id::bigint
   from archive.records ar
   where ar.source_table='part_cost_history' and ar.payload->>'part_id'=o.part_id::text
    and ar.source_date<=(o.approved_at at time zone 'America/Argentina/Buenos_Aires')::date
    and (ar.payload->>'recorded_at')::timestamptz<=o.approved_at
  ) c order by c.recorded_at desc,c.record_id desc limit 1
 ) cost on true
 where o.kind='extraction' and o.status='approved'
   and o.approved_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
   and o.approved_at < ((p_to+1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
   and (p_depot_id is null or o.source_depot_id=p_depot_id)
   and ((select public.has_app_role('admin')) or o.source_depot_id=v_assigned_depot)
 group by d.id,d.name,p.id,p.internal_code,p.manufacturer_code,p.description
 order by d.name,p.internal_code;
end $$;

commit;
