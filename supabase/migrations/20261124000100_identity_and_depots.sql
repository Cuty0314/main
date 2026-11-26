begin;

create type public.app_role as enum ('admin', 'stock_responsible', 'requester');
create type public.depot_kind as enum ('central', 'secondary');

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  is_active boolean not null default true,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  role public.app_role not null,
  assigned_at timestamptz not null default now(),
  assigned_by uuid references public.profiles(user_id) on delete set null,
  primary key (user_id, role)
);

create table public.depots (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  kind public.depot_kind not null,
  sort_order smallint not null unique,
  check ((kind = 'central' and sort_order = 1) or (kind = 'secondary' and sort_order between 2 and 6))
);

create table public.depot_responsibles (
  depot_id uuid primary key references public.depots(id) on delete restrict,
  user_id uuid not null unique references public.profiles(user_id) on delete restrict,
  assigned_at timestamptz not null default now(),
  assigned_by uuid references public.profiles(user_id) on delete set null
);

create table public.audit_events (
  id bigint generated always as identity primary key,
  actor_user_id uuid references public.profiles(user_id) on delete set null,
  target_user_id uuid references public.profiles(user_id) on delete set null,
  event_type text not null check (length(trim(event_type)) > 0),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index user_roles_user_id_idx on public.user_roles(user_id);
create index depot_responsibles_user_id_idx on public.depot_responsibles(user_id);
create index audit_events_created_at_idx on public.audit_events(created_at desc);
create index audit_events_target_user_id_idx on public.audit_events(target_user_id);

insert into public.depots (code, name, kind, sort_order) values
  ('CENTRAL', 'Depósito central', 'central', 1),
  ('SEC-01', 'Depósito secundario 1', 'secondary', 2),
  ('SEC-02', 'Depósito secundario 2', 'secondary', 3),
  ('SEC-03', 'Depósito secundario 3', 'secondary', 4),
  ('SEC-04', 'Depósito secundario 4', 'secondary', 5),
  ('SEC-05', 'Depósito secundario 5', 'secondary', 6);

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, email, full_name)
  values (new.id, lower(new.email), coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (user_id) do update set email = excluded.email;
  return new;
end;
$$;

create trigger on_auth_user_created_or_email_updated
after insert or update of email on auth.users
for each row execute function public.handle_new_auth_user();

create or replace function public.is_app_user_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid())
      and p.is_active
      and not p.must_change_password
  );
$$;

create or replace function public.has_app_role(required_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.user_id = ur.user_id
    where ur.user_id = (select auth.uid())
      and ur.role = required_role
      and p.is_active
      and not p.must_change_password
  );
$$;

revoke all on function public.is_app_user_active() from public, anon;
revoke all on function public.has_app_role(public.app_role) from public, anon;
grant execute on function public.is_app_user_active() to authenticated;
grant execute on function public.has_app_role(public.app_role) to authenticated;

grant usage on type public.app_role to authenticated;
grant usage on type public.depot_kind to authenticated;
revoke all on table public.profiles, public.user_roles, public.depots, public.depot_responsibles, public.audit_events from anon, authenticated;
grant select on table public.profiles, public.user_roles, public.depots, public.depot_responsibles, public.audit_events to authenticated;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.depots enable row level security;
alter table public.depot_responsibles enable row level security;
alter table public.audit_events enable row level security;

create policy profiles_select_self_or_admin on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_app_role('admin')));

create policy user_roles_select_self_or_admin on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_app_role('admin')));

create policy depots_select_active_users on public.depots
  for select to authenticated
  using ((select public.is_app_user_active()));

create policy depot_responsibles_select_self_or_admin on public.depot_responsibles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_app_role('admin')));

create policy audit_events_select_admin on public.audit_events
  for select to authenticated
  using ((select public.has_app_role('admin')));

create or replace function public.validate_depot_responsible()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_roles ur
    join public.profiles p on p.user_id = ur.user_id
    where ur.user_id = new.user_id
      and ur.role = 'stock_responsible'
      and p.is_active
  ) then
    raise exception 'A depot responsible must be an active stock_responsible user';
  end if;
  return new;
end;
$$;

create trigger depot_responsible_requires_role
before insert or update on public.depot_responsibles
for each row execute function public.validate_depot_responsible();

create or replace function public.audit_identity_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_user uuid;
  v_role text;
  v_depot uuid;
begin
  if tg_table_name = 'user_roles' then
    if tg_op = 'DELETE' then
      v_user := old.user_id;
      v_role := old.role::text;
    else
      v_user := new.user_id;
      v_role := new.role::text;
    end if;
    insert into public.audit_events(actor_user_id, target_user_id, event_type, details)
    values (v_actor, v_user, 'user_role.' || lower(tg_op), jsonb_build_object('role', v_role));
  else
    if tg_op = 'DELETE' then
      v_user := old.user_id;
      v_depot := old.depot_id;
    else
      v_user := new.user_id;
      v_depot := new.depot_id;
    end if;
    insert into public.audit_events(actor_user_id, target_user_id, event_type, details)
    values (v_actor, v_user, 'depot_responsible.' || lower(tg_op), jsonb_build_object('depot_id', v_depot));
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger audit_user_role_changes
after insert or update or delete on public.user_roles
for each row execute function public.audit_identity_change();

create trigger audit_depot_responsible_changes
after insert or update or delete on public.depot_responsibles
for each row execute function public.audit_identity_change();

create or replace function public.admin_assign_access(
  target_user_id uuid,
  target_roles public.app_role[],
  target_depot_id uuid,
  actor_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_roles ur
    join public.profiles p on p.user_id = ur.user_id
    where ur.user_id = actor_user_id and ur.role = 'admin'
      and p.is_active and not p.must_change_password
  ) then
    raise exception 'Administrator authorization required';
  end if;

  if not exists (select 1 from public.profiles p where p.user_id = target_user_id and p.is_active) then
    raise exception 'Target user must be active';
  end if;

  if coalesce(cardinality(target_roles), 0) = 0 then
    raise exception 'At least one role is required';
  end if;
  if ('stock_responsible' = any(target_roles)) <> (target_depot_id is not null) then
    raise exception 'Stock responsible role and depot assignment must be provided together';
  end if;

  delete from public.depot_responsibles where user_id = target_user_id;
  delete from public.user_roles where user_id = target_user_id;
  insert into public.user_roles(user_id, role, assigned_by)
  select target_user_id, distinct_role, actor_user_id
  from (select distinct unnest(target_roles) as distinct_role) roles;

  if target_depot_id is not null then
    insert into public.depot_responsibles(depot_id, user_id, assigned_by)
    values (target_depot_id, target_user_id, actor_user_id);
  end if;
end;
$$;

create or replace function public.admin_deactivate_user(target_user_id uuid, actor_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_roles ur
    join public.profiles p on p.user_id = ur.user_id
    where ur.user_id = actor_user_id and ur.role = 'admin'
      and p.is_active and not p.must_change_password
  ) then
    raise exception 'Administrator authorization required';
  end if;

  update public.profiles set is_active = false where user_id = target_user_id and is_active;
  if not found then raise exception 'Active target user not found'; end if;
  delete from public.depot_responsibles where user_id = target_user_id;
  insert into public.audit_events(actor_user_id, target_user_id, event_type)
  values (actor_user_id, target_user_id, 'user.deactivated');
end;
$$;

revoke all on function public.admin_assign_access(uuid, public.app_role[], uuid, uuid) from public, anon, authenticated;
revoke all on function public.admin_deactivate_user(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_assign_access(uuid, public.app_role[], uuid, uuid) to service_role;
grant execute on function public.admin_deactivate_user(uuid, uuid) to service_role;revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.validate_depot_responsible() from public, anon, authenticated;
revoke all on function public.audit_identity_change() from public, anon, authenticated;
commit;
