-- pgTAP checks for FIFO approval, unit reservations and dual approvals.
begin;
select plan(9);
select ok(has_column('public','stock_request_lines','approved_by'), 'request line approval actor is recorded');
select ok(has_column('public','stock_request_lines','approved_at'), 'request line approval time is recorded');
select ok(has_column('public','part_units','reserved_for_request_line'), 'request approval can reserve units');
select ok(has_column('public','part_units','reserved_for_operation'), 'operation approval can reserve units');
select ok(has_function_privilege('authenticated','public.approve_stock_request_line(uuid)','execute'), 'admins can use the guarded FIFO approval RPC');
select ok(has_function_privilege('authenticated','public.record_request_dispatch(uuid,integer)','execute'), 'central responsible can record a request dispatch through RPC');
select ok(has_function_privilege('authenticated','public.record_stock_extraction(uuid,integer,text)','execute'), 'depot responsible can record consumption extraction');
select ok(has_function_privilege('authenticated','public.responsible_approve_inventory_operation(uuid,boolean)','execute'), 'responsible approval is available through guarded RPC');
select ok(has_function_privilege('authenticated','public.admin_approve_inventory_operation(uuid,boolean)','execute'), 'admin approval is available through guarded RPC');
select * from finish();
rollback;
