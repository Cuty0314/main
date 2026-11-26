begin;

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
   select h.unit_cost from public.part_cost_history h
   where h.part_id=o.part_id and h.recorded_at<=o.approved_at
   order by h.recorded_at desc,h.id desc limit 1
 ) cost on true
 where o.kind='extraction' and o.status='approved'
   and o.approved_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
   and o.approved_at < ((p_to+1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
   and (p_depot_id is null or o.source_depot_id=p_depot_id)
   and ((select public.has_app_role('admin')) or o.source_depot_id=v_assigned_depot)
 group by d.id,d.name,p.id,p.internal_code,p.manufacturer_code,p.description
 order by d.name,p.internal_code;
end $$;

create or replace function public.get_stock_valuation_report(p_depot_id uuid default null)
returns table(
 depot_id uuid,depot_name text,part_id uuid,internal_code text,manufacturer_code text,description text,
 quantity bigint,unit_cost numeric,total_value numeric
)
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=(select auth.uid()); v_assigned_depot uuid;
begin
 if not public.is_app_user_active() then raise exception 'Active application account required'; end if;
 if not (select public.has_app_role('admin')) and not (select public.has_app_role('stock_responsible')) then raise exception 'Report access required'; end if;
 if not (select public.has_app_role('admin')) then
  select dr.depot_id into v_assigned_depot from public.depot_responsibles dr where dr.user_id=v_actor;
  if v_assigned_depot is null then raise exception 'Assigned depot required'; end if;
  if p_depot_id is not null and p_depot_id<>v_assigned_depot then raise exception 'Cannot report another depot'; end if;
 end if;
 if p_depot_id is not null and not exists(select 1 from public.depots where id=p_depot_id) then raise exception 'Depot not found'; end if;
 return query
 select d.id,d.name,p.id,p.internal_code,p.manufacturer_code,p.description,
   count(u.id)::bigint,p.reference_cost,(count(u.id)*p.reference_cost)::numeric
 from public.depots d cross join public.parts p
 left join public.part_units u on u.part_id=p.id and u.depot_id=d.id
 where (p_depot_id is null or d.id=p_depot_id)
   and ((select public.has_app_role('admin')) or d.id=v_assigned_depot)
 group by d.id,d.name,p.id,p.internal_code,p.manufacturer_code,p.description,p.reference_cost
 having count(u.id)>0
 order by d.name,p.internal_code;
end $$;

create or replace function public.get_audit_timeline(p_from date,p_to date,p_limit integer default 200,p_offset integer default 0)
returns table(
 source text,event_id text,actor_user_id uuid,actor_name text,event_type text,
 entity_table text,entity_id text,details jsonb,occurred_at timestamptz
)
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_app_user_active() or not (select public.has_app_role('admin')) then raise exception 'Administrator authorization required'; end if;
 if p_from is null or p_to is null or p_from>p_to or p_to>(now() at time zone 'America/Argentina/Buenos_Aires')::date then raise exception 'Invalid audit date range'; end if;
 if p_limit is null or p_limit<1 or p_limit>500 or p_offset is null or p_offset<0 then raise exception 'Invalid audit pagination'; end if;
 return query
 with events as (
  select 'operativa'::text as source,e.id::text as event_id,e.actor_user_id,
    e.event_type,e.entity_table,e.entity_id::text as entity_id,e.details,e.created_at as occurred_at
  from public.inventory_audit_events e
  where e.created_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
    and e.created_at < ((p_to+1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
  union all
  select 'identidad'::text,e.id::text,e.actor_user_id,e.event_type,'profiles'::text,e.target_user_id::text,e.details,e.created_at
  from public.audit_events e
  where e.created_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
    and e.created_at < ((p_to+1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
 )
 select e.source,e.event_id,e.actor_user_id,coalesce(nullif(p.full_name,''),p.email,'Usuario desactivado')::text,
   e.event_type,e.entity_table,e.entity_id,e.details,e.occurred_at
 from events e left join public.profiles p on p.user_id=e.actor_user_id
 order by e.occurred_at desc,e.event_id desc limit p_limit offset p_offset;
end $$;

revoke all on function public.get_consumption_report(date,date,uuid) from public,anon;
revoke all on function public.get_stock_valuation_report(uuid) from public,anon;
revoke all on function public.get_audit_timeline(date,date,integer,integer) from public,anon;
grant execute on function public.get_consumption_report(date,date,uuid) to authenticated;
grant execute on function public.get_stock_valuation_report(uuid) to authenticated;
grant execute on function public.get_audit_timeline(date,date,integer,integer) to authenticated;
commit;
