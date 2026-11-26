-- One-time bootstrap for the first administrator only.
-- 1. Create the owner account in Supabase Auth using a trusted dashboard session.
-- 2. Replace the placeholder email below with that exact account email.
-- 3. Run this file from the Supabase SQL Editor as the project owner.
-- Do not run this script for ordinary users.
begin;
insert into public.profiles (user_id, email, full_name, is_active, must_change_password)
select id, lower(email), coalesce(raw_user_meta_data ->> 'full_name', 'Administrador inicial'), true, false
from auth.users
where lower(email) = lower('REEMPLAZAR_CON_EMAIL_ADMIN')
on conflict (user_id) do update set is_active = true;

insert into public.user_roles (user_id, role)
select user_id, 'admin'::public.app_role from public.profiles
where lower(email) = lower('REEMPLAZAR_CON_EMAIL_ADMIN')
on conflict (user_id, role) do nothing;
commit;
