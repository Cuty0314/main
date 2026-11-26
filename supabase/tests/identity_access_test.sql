-- pgTAP checks for the identity, roles, depot and RLS migration.
begin;
select plan(8);
select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'profiles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.user_roles'::regclass), 'user_roles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.depots'::regclass), 'depots has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.depot_responsibles'::regclass), 'depot_responsibles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.audit_events'::regclass), 'audit_events has RLS enabled');
select is((select count(*)::integer from public.depots), 6, 'six depots are seeded');
select is((select count(*)::integer from public.depots where kind = 'central'), 1, 'exactly one seeded depot is central');
select ok(not has_table_privilege('anon', 'public.profiles', 'select'), 'anonymous role cannot read profiles');
select * from finish();
rollback;
