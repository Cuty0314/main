-- pgTAP checks for inventory, unit tracking, requests and RLS.
begin;
select plan(12);
select ok((select relrowsecurity from pg_class where oid = 'public.providers'::regclass), 'providers has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.parts'::regclass), 'parts has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.part_cost_history'::regclass), 'part_cost_history has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.part_units'::regclass), 'part_units has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.stock_requests'::regclass), 'stock_requests has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.stock_request_lines'::regclass), 'stock_request_lines has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.inventory_operations'::regclass), 'inventory_operations has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.inventory_operation_units'::regclass), 'inventory_operation_units has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.purchase_replenishment_needs'::regclass), 'purchase_replenishment_needs has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.inventory_audit_events'::regclass), 'inventory audit has RLS enabled');
select ok(not has_table_privilege('anon', 'public.part_units', 'select'), 'anonymous role cannot read units');
select ok(has_function_privilege('authenticated', 'public.submit_stock_request(uuid,integer,uuid)', 'execute'), 'active users can submit requests through the validated RPC');
select * from finish();
rollback;
