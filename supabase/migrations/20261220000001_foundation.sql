-- 001 Foundation: tenancy, staff, roles/permissions, devices, audit, idempotency, settings, helpers.
set check_function_bodies = off;
-- All business writes go through SECURITY DEFINER functions in `public.api_*` with a fixed search_path.
-- Internal helpers live in schema `app`, which is NOT exposed through the Data API.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists app;
revoke all on schema app from public;

-- ---------- tenancy ----------
create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  created_at timestamptz not null default now()
);
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id),
  name text not null,
  timezone text not null default 'Asia/Kolkata',
  currency text not null default 'INR' check (currency = 'INR'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, restaurant_id)
);
create table public.app_settings (
  branch_id uuid primary key references public.branches(id),
  require_owner_mfa boolean not null default true,
  round_to_rupee boolean not null default true,
  claim_token_hours int not null default 72 check (claim_token_hours between 1 and 720),
  public_base_url text
);

-- ---------- roles & permissions ----------
create table public.roles (code text primary key, label text not null);
create table public.permissions (code text primary key);
create table public.role_permissions (
  role text not null references public.roles(code),
  permission text not null references public.permissions(code),
  primary key (role, permission)
);
insert into public.roles values ('owner','Owner'),('manager','Manager'),('waiter','Waiter'),('order_exec','Order executive'),('cashier','Cashier'),('kitchen','Kitchen');
insert into public.permissions (code) select unnest(array[
  'menu.manage','menu.price','menu.availability','tables.manage','staff.manage','rewards.manage','reports.view','audit.view','members.view','campaigns.manage',
  'floor.view','table.open','table.close','order.create','order.accept','order.serve','order.collect','order.cancel_item','kot.view','kot.transition',
  'invoice.finalize','invoice.view','payment.record','cash.manage','refund.approve','print']);
insert into public.role_permissions select 'owner', code from public.permissions;
insert into public.role_permissions (role, permission) select 'manager', unnest(array['reports.view','audit.view','members.view','floor.view','table.open','table.close','order.create','order.accept','order.serve','order.collect','order.cancel_item','kot.view','invoice.finalize','invoice.view','refund.approve','print','menu.availability']);
insert into public.role_permissions (role, permission) select 'waiter', unnest(array['floor.view','table.open','table.close','order.create','order.accept','order.serve','kot.view']);
insert into public.role_permissions (role, permission) select 'order_exec', unnest(array['order.create','order.accept','order.collect','kot.view','print']);
insert into public.role_permissions (role, permission) select 'cashier', unnest(array['invoice.finalize','invoice.view','payment.record','cash.manage','print','members.view','floor.view']);
insert into public.role_permissions (role, permission) select 'kitchen', unnest(array['kot.view','kot.transition']);

-- ---------- staff & devices ----------
create table public.staff (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  branch_id uuid not null references public.branches(id),
  name text not null check (length(name) between 1 and 80),
  email text not null,
  role text not null references public.roles(code),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, branch_id)
);
create unique index staff_email_uq on public.staff (lower(email));
create table public.staff_roles (staff_id uuid references public.staff(id), role text references public.roles(code), primary key (staff_id, role));
create table public.shifts (id uuid primary key default gen_random_uuid(), branch_id uuid not null references public.branches(id), name text not null, starts time not null, ends time not null);
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  kind text not null check (kind in ('kiosk','tv','cashier_android','kitchen_display')),
  name text not null,
  auth_user_id uuid unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- audit (append-only) ----------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  branch_id uuid references public.branches(id),
  at timestamptz not null default now(),
  actor_staff_id uuid references public.staff(id),
  actor_label text not null,
  action text not null,
  detail text not null default ''
);
create index audit_logs_branch_at on public.audit_logs (branch_id, at desc);
create function app.audit_immutable() returns trigger language plpgsql as $$ begin raise exception 'FORBIDDEN: audit log is append-only'; end $$;
create trigger audit_no_update before update or delete on public.audit_logs for each row execute function app.audit_immutable();

-- ---------- idempotency & rate limits ----------
create table public.idempotency_keys (
  actor text not null,
  action text not null,
  request_id text not null,
  request_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (actor, action, request_id)
);
create table app.rate_limits (key text primary key, window_start timestamptz not null, count int not null);

-- ---------- helpers ----------
create function app.err(p_code text, p_msg text) returns void language plpgsql as $$
begin
  raise exception '%: %', p_code, p_msg using errcode = 'P0001';
end $$;

create function app.default_branch() returns uuid language sql stable as $$
  select id from public.branches where active order by created_at limit 1
$$;

create function app.ist_date(p timestamptz default now()) returns date language sql immutable as $$
  select (p at time zone 'Asia/Kolkata')::date
$$;

create function app.random_code(p_len int, p_alphabet text default 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') returns text language plpgsql volatile as $$
declare b bytea := extensions.gen_random_bytes(p_len); out text := ''; i int;
begin
  for i in 0 .. p_len - 1 loop
    out := out || substr(p_alphabet, (get_byte(b, i) % length(p_alphabet)) + 1, 1);
  end loop;
  return out;
end $$;

create function app.sha256_hex(p text) returns text language sql immutable as $$
  select encode(extensions.digest(convert_to(p, 'UTF8'), 'sha256'), 'hex')
$$;

create function app.is_anonymous() returns boolean language sql stable as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

-- Current active staff member, or NULL. Re-checked on every call (suspension is immediate).
create function app.current_staff() returns public.staff language sql stable security definer set search_path = public, app, pg_temp as $$
  select s.* from public.staff s
  where s.auth_user_id = auth.uid() and s.active and not app.is_anonymous()
  limit 1
$$;

create function app.has_perm(p_role text, p_perm text) returns boolean language sql stable as $$
  select exists (select 1 from public.role_permissions where role = p_role and permission = p_perm)
$$;

-- Authorise the caller for a permission. Owner actions require MFA (AAL2) unless disabled in settings.
create function app.require(p_perm text) returns public.staff language plpgsql stable as $$
declare s public.staff; mfa boolean;
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Please sign in'); end if;
  s := app.current_staff();
  if s.id is null then perform app.err('FORBIDDEN', 'Not an active staff account'); end if;
  if not app.has_perm(s.role, p_perm) then perform app.err('FORBIDDEN', format('Your role (%s) cannot do this', s.role)); end if;
  if s.role = 'owner' then
    select coalesce(require_owner_mfa, true) into mfa from public.app_settings where branch_id = s.branch_id;
    if coalesce(mfa, true) and coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
      perform app.err('UNAUTHORIZED', 'Owner MFA required — open Admin → Security to set up your authenticator, then sign in again');
    end if;
  end if;
  return s;
end $$;

create function app.audit(p_staff public.staff, p_action text, p_detail text) returns void language sql as $$
  insert into public.audit_logs (branch_id, actor_staff_id, actor_label, action, detail)
  values (coalesce(p_staff.branch_id, app.default_branch()), p_staff.id, coalesce(p_staff.name, 'system'), p_action, coalesce(p_detail, ''))
$$;
create function app.audit_label(p_label text, p_action text, p_detail text) returns void language sql as $$
  insert into public.audit_logs (branch_id, actor_label, action, detail) values (app.default_branch(), p_label, p_action, coalesce(p_detail, ''))
$$;

-- Idempotency: same (actor, action, request_id) returns the stored result; a different payload is a CONFLICT.
create function app.idem_get(p_actor text, p_action text, p_rid text, p_body jsonb) returns jsonb language plpgsql as $$
declare r public.idempotency_keys;
begin
  if p_rid is null or length(p_rid) < 8 then perform app.err('VALIDATION', 'request id required'); end if;
  perform pg_advisory_xact_lock(hashtext(p_actor || '|' || p_action || '|' || p_rid));
  select * into r from public.idempotency_keys where actor = p_actor and action = p_action and request_id = p_rid;
  if not found then return null; end if;
  if r.request_hash <> app.sha256_hex(p_body::text) then perform app.err('CONFLICT', 'Request ID reused with a different payload'); end if;
  return r.result;
end $$;
create function app.idem_put(p_actor text, p_action text, p_rid text, p_body jsonb, p_result jsonb) returns jsonb language sql as $$
  insert into public.idempotency_keys (actor, action, request_id, request_hash, result)
  values (p_actor, p_action, p_rid, app.sha256_hex(p_body::text), p_result) on conflict do nothing;
  select p_result;
$$;

create function app.rate_limit(p_key text, p_max int, p_window interval) returns void language plpgsql as $$
declare r app.rate_limits;
begin
  insert into app.rate_limits as rl (key, window_start, count) values (p_key, now(), 1)
  on conflict (key) do update set
    count = case when rl.window_start < now() - p_window then 1 else rl.count + 1 end,
    window_start = case when rl.window_start < now() - p_window then now() else rl.window_start end
  returning * into r;
  if r.count > p_max then perform app.err('RETRYABLE', 'Too many attempts — please wait a few minutes'); end if;
end $$;

-- ---------- RLS: deny by default ----------
alter table public.restaurants enable row level security;
alter table public.branches enable row level security;
alter table public.app_settings enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.staff enable row level security;
alter table public.staff_roles enable row level security;
alter table public.shifts enable row level security;
alter table public.devices enable row level security;
alter table public.audit_logs enable row level security;
alter table public.idempotency_keys enable row level security;
alter table app.rate_limits enable row level security;

-- ---------- identity RPC ----------
create function public.api_me() returns jsonb language sql stable security definer set search_path = public, app, pg_temp as $$
  select case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'role', s.role, 'branchId', s.branch_id, 'active', s.active, 'email', s.email) end
  from (select (app.current_staff()).*) s
$$;

-- Bootstrap: run once from the SQL editor (service role) after the owner signs up in Supabase Auth.
create function app.bootstrap_owner(p_email text, p_name text default 'Owner') returns uuid language plpgsql security definer set search_path = public, app, pg_temp as $$
declare uid uuid; sid uuid; b uuid := app.default_branch();
begin
  select id into uid from auth.users where lower(email) = lower(p_email);
  if uid is null then raise exception 'No auth user with email % — create it in Authentication → Users first', p_email; end if;
  insert into public.staff (auth_user_id, branch_id, name, email, role) values (uid, b, p_name, p_email, 'owner')
  on conflict (auth_user_id) do update set role = 'owner', active = true returning id into sid;
  return sid;
end $$;
revoke all on function app.bootstrap_owner(text, text) from public;
