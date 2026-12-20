-- 002 Menu, price history, cost data, tables, zones, sessions, assignments.
set check_function_bodies = off;

create table public.menu_state (branch_id uuid primary key references public.branches(id), version int not null default 1);

create table public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  name text not null check (length(name) between 1 and 60),
  sort int not null default 0
);

create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  category_id uuid not null references public.menu_categories(id),
  name text not null check (length(name) between 1 and 80),
  description text not null default '',
  emoji text not null default '🍛',
  veg boolean not null default true,
  spicy boolean not null default false,
  allergens text[] not null default '{}',
  station text not null default 'biryani' check (station in ('biryani','grill','beverages','desserts')),
  tax_rate_bp int not null default 500 check (tax_rate_bp between 0 and 2800),
  price_paise bigint not null check (price_paise >= 0),
  cost_paise bigint not null default 0 check (cost_paise >= 0),
  available boolean not null default true,
  published boolean not null default true,
  updated_at timestamptz not null default now()
);
create index menu_items_branch on public.menu_items (branch_id, category_id);

create table public.variants (id uuid primary key default gen_random_uuid(), item_id uuid not null references public.menu_items(id), name text not null, price_delta_paise bigint not null default 0);

create table public.price_versions (
  id bigint generated always as identity primary key,
  branch_id uuid not null references public.branches(id),
  item_id uuid not null references public.menu_items(id),
  old_paise bigint,
  amount_paise bigint not null check (amount_paise >= 0),
  tax_code int not null,
  effective_at timestamptz not null default now(),
  by_label text not null
);
create index price_versions_item on public.price_versions (item_id, effective_at desc);

create table public.table_zones (id uuid primary key default gen_random_uuid(), branch_id uuid not null references public.branches(id), name text not null, unique (branch_id, name));

create table public.restaurant_tables (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  label text not null check (length(label) between 1 and 20),
  zone text not null default 'Main Hall',
  capacity int not null default 4 check (capacity between 1 and 40),
  active boolean not null default true,
  code text not null unique default ('BSQ' || app.random_code(10)), -- opaque, stable, printed in the QR
  assigned_waiter_id uuid references public.staff(id),
  needs_cleaning boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index restaurant_tables_active_label on public.restaurant_tables (branch_id, lower(label)) where active;

create table public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  table_id uuid not null references public.restaurant_tables(id),
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  opened_by uuid references public.staff(id),
  closed_at timestamptz
);
create unique index table_sessions_one_open on public.table_sessions (table_id) where status = 'open';

create table public.table_assignments (table_id uuid references public.restaurant_tables(id), staff_id uuid references public.staff(id), assigned_at timestamptz default now(), primary key (table_id, staff_id));

alter table public.menu_state enable row level security;
alter table public.menu_categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.variants enable row level security;
alter table public.price_versions enable row level security;
alter table public.table_zones enable row level security;
alter table public.restaurant_tables enable row level security;
alter table public.table_sessions enable row level security;
alter table public.table_assignments enable row level security;

-- Realtime: staff of the branch may read sessions (hint channel only).
create policy staff_read_sessions on public.table_sessions for select to authenticated using (branch_id = (app.current_staff()).branch_id);

-- ---------- menu RPCs ----------
create function app.menu_version(p_branch uuid) returns int language sql stable as $$
  select coalesce((select version from public.menu_state where branch_id = p_branch), 1)
$$;
create function app.bump_menu(p_branch uuid) returns int language sql as $$
  insert into public.menu_state (branch_id, version) values (p_branch, 2)
  on conflict (branch_id) do update set version = public.menu_state.version + 1 returning version
$$;

create function app.item_json(i public.menu_items, p_with_cost boolean) returns jsonb language sql stable as $$
  select jsonb_build_object('id', i.id, 'categoryId', i.category_id, 'name', i.name, 'description', i.description, 'pricePaise', i.price_paise,
    'taxRateBp', i.tax_rate_bp, 'veg', i.veg, 'spicy', i.spicy, 'allergens', to_jsonb(i.allergens), 'available', i.available, 'station', i.station, 'emoji', i.emoji)
    || case when p_with_cost then jsonb_build_object('costPaise', i.cost_paise, 'published', i.published) else '{}'::jsonb end
$$;

-- Public projection: published items only, never cost.
create function public.api_public_menu() returns jsonb language sql stable security definer set search_path = public, app, pg_temp as $$
  select jsonb_build_object(
    'version', app.menu_version(app.default_branch()),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'sort', c.sort) order by c.sort, c.name) from public.menu_categories c where c.branch_id = app.default_branch()), '[]'),
    'items', coalesce((select jsonb_agg(app.item_json(i, false) order by i.name) from public.menu_items i where i.branch_id = app.default_branch() and i.published), '[]'))
$$;

create function public.api_admin_menu() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('menu.availability'); owner boolean := s.role = 'owner';
begin
  return jsonb_build_object(
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'sort', c.sort) order by c.sort) from public.menu_categories c where c.branch_id = s.branch_id), '[]'),
    'items', coalesce((select jsonb_agg(app.item_json(i, true) || case when owner then '{}'::jsonb else jsonb_build_object('costPaise', 0) end order by i.name) from public.menu_items i where i.branch_id = s.branch_id), '[]'));
end $$;

create function public.api_upsert_menu_item(p_item jsonb) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('menu.manage'); r public.menu_items; old_price bigint;
  v_price bigint := (p_item ->> 'pricePaise')::bigint; v_cost bigint := (p_item ->> 'costPaise')::bigint; v_id uuid := nullif(p_item ->> 'id', '')::uuid;
begin
  if coalesce(trim(p_item ->> 'name'), '') = '' then perform app.err('VALIDATION', 'Name required'); end if;
  if v_price is null or v_price < 0 or v_cost is null or v_cost < 0 then perform app.err('VALIDATION', 'Invalid price or cost'); end if;
  if not exists (select 1 from public.menu_categories where id = (p_item ->> 'categoryId')::uuid and branch_id = s.branch_id) then perform app.err('VALIDATION', 'Unknown category'); end if;
  if v_id is not null then
    select price_paise into old_price from public.menu_items where id = v_id and branch_id = s.branch_id for update;
    if not found then perform app.err('NOT_FOUND', 'Item not found'); end if;
    update public.menu_items set
      category_id = (p_item ->> 'categoryId')::uuid, name = trim(p_item ->> 'name'), description = coalesce(p_item ->> 'description', description),
      emoji = coalesce(nullif(p_item ->> 'emoji', ''), emoji), veg = coalesce((p_item ->> 'veg')::boolean, veg), spicy = coalesce((p_item ->> 'spicy')::boolean, spicy),
      allergens = coalesce((select array_agg(x) from jsonb_array_elements_text(p_item -> 'allergens') x), allergens),
      station = coalesce(p_item ->> 'station', station), tax_rate_bp = coalesce((p_item ->> 'taxRateBp')::int, tax_rate_bp),
      price_paise = v_price, cost_paise = v_cost, available = coalesce((p_item ->> 'available')::boolean, available),
      published = coalesce((p_item ->> 'published')::boolean, published), updated_at = now()
    where id = v_id returning * into r;
    if old_price <> v_price then
      insert into public.price_versions (branch_id, item_id, old_paise, amount_paise, tax_code, by_label) values (s.branch_id, r.id, old_price, v_price, r.tax_rate_bp, s.name);
      perform app.audit(s, 'menu.price', format('%s: %s → %s paise', r.name, old_price, v_price));
    end if;
  else
    insert into public.menu_items (branch_id, category_id, name, description, emoji, veg, spicy, allergens, station, tax_rate_bp, price_paise, cost_paise, available, published)
    values (s.branch_id, (p_item ->> 'categoryId')::uuid, trim(p_item ->> 'name'), coalesce(p_item ->> 'description', ''), coalesce(nullif(p_item ->> 'emoji', ''), '🍛'),
      coalesce((p_item ->> 'veg')::boolean, true), coalesce((p_item ->> 'spicy')::boolean, false),
      coalesce((select array_agg(x) from jsonb_array_elements_text(p_item -> 'allergens') x), '{}'), coalesce(p_item ->> 'station', 'biryani'),
      coalesce((p_item ->> 'taxRateBp')::int, 500), v_price, v_cost, coalesce((p_item ->> 'available')::boolean, true), coalesce((p_item ->> 'published')::boolean, true))
    returning * into r;
    insert into public.price_versions (branch_id, item_id, old_paise, amount_paise, tax_code, by_label) values (s.branch_id, r.id, null, v_price, r.tax_rate_bp, s.name);
  end if;
  perform app.audit(s, 'menu.publish', format('%s (menu v%s)', r.name, app.bump_menu(s.branch_id)));
  return app.item_json(r, true);
end $$;

create function public.api_set_availability(p_item_id uuid, p_available boolean) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('menu.availability'); n text;
begin
  update public.menu_items set available = p_available, updated_at = now() where id = p_item_id and branch_id = s.branch_id returning name into n;
  if n is null then perform app.err('NOT_FOUND', 'Item not found'); end if;
  perform app.audit(s, 'menu.availability', format('%s: %s', n, case when p_available then 'available' else 'sold out' end));
end $$;

create function public.api_upsert_category(p_name text, p_id uuid default null) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('menu.manage');
begin
  if coalesce(trim(p_name), '') = '' then perform app.err('VALIDATION', 'Name required'); end if;
  if p_id is null then
    insert into public.menu_categories (branch_id, name, sort) values (s.branch_id, trim(p_name), (select coalesce(max(sort), 0) + 1 from public.menu_categories where branch_id = s.branch_id));
  else
    update public.menu_categories set name = trim(p_name) where id = p_id and branch_id = s.branch_id;
  end if;
  perform app.bump_menu(s.branch_id);
  perform app.audit(s, 'menu.category', p_name);
end $$;

create function public.api_price_history() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('menu.price');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('itemId', p.item_id, 'itemName', i.name, 'oldPaise', p.old_paise, 'newPaise', p.amount_paise, 'at', p.effective_at, 'by', p.by_label) order by p.effective_at desc, p.id desc)
    from (select * from public.price_versions where branch_id = s.branch_id order by effective_at desc, id desc limit 200) p join public.menu_items i on i.id = p.item_id), '[]');
end $$;

-- ---------- tables ----------
create function app.table_json(t public.restaurant_tables, p_with_code boolean) returns jsonb language sql stable as $$
  select jsonb_build_object('id', t.id, 'label', t.label, 'zone', t.zone, 'capacity', t.capacity, 'active', t.active, 'assignedWaiterId', t.assigned_waiter_id)
    || case when p_with_code then jsonb_build_object('code', t.code) else '{}'::jsonb end
$$;

create function public.api_list_tables() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.current_staff();
begin
  if s.id is null then perform app.err('UNAUTHORIZED', 'Please sign in'); end if;
  return coalesce((select jsonb_agg(app.table_json(t, s.role = 'owner') order by t.created_at, t.label) from public.restaurant_tables t where t.branch_id = s.branch_id), '[]');
end $$;

create function public.api_table_by_code(p_code text) returns jsonb language sql stable security definer set search_path = public, app, pg_temp as $$
  select jsonb_build_object('id', t.id, 'label', t.label, 'active', t.active,
    'hasOpenSession', exists (select 1 from public.table_sessions s where s.table_id = t.id and s.status = 'open'))
  from public.restaurant_tables t where t.code = p_code
$$;

create function public.api_create_table(p_label text, p_zone text, p_capacity int) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('tables.manage'); t public.restaurant_tables;
begin
  if coalesce(trim(p_label), '') = '' then perform app.err('VALIDATION', 'Label required'); end if;
  if p_capacity is null or p_capacity < 1 or p_capacity > 40 then perform app.err('VALIDATION', 'Capacity 1–40'); end if;
  begin
    insert into public.restaurant_tables (branch_id, label, zone, capacity) values (s.branch_id, trim(p_label), coalesce(nullif(trim(p_zone), ''), 'Main Hall'), p_capacity) returning * into t;
  exception when unique_violation then perform app.err('CONFLICT', format('An active table is already labelled %s', trim(p_label)));
  end;
  insert into public.table_zones (branch_id, name) values (s.branch_id, t.zone) on conflict do nothing;
  perform app.audit(s, 'table.create', t.label);
  return app.table_json(t, true);
end $$;

create function public.api_update_table(p_table_id uuid, p_patch jsonb) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('tables.manage'); t public.restaurant_tables;
begin
  select * into t from public.restaurant_tables where id = p_table_id and branch_id = s.branch_id for update;
  if not found then perform app.err('NOT_FOUND', 'Table not found'); end if;
  if (p_patch ->> 'active')::boolean is false and exists (select 1 from public.table_sessions where table_id = t.id and status = 'open') then
    perform app.err('INVALID_STATE', 'Close the open session first');
  end if;
  if p_patch ? 'assignedWaiterId' and p_patch ->> 'assignedWaiterId' is not null
     and not exists (select 1 from public.staff where id = (p_patch ->> 'assignedWaiterId')::uuid and branch_id = s.branch_id) then
    perform app.err('VALIDATION', 'Waiter not in this branch');
  end if;
  begin
    update public.restaurant_tables set
      label = coalesce(nullif(trim(p_patch ->> 'label'), ''), label), zone = coalesce(nullif(trim(p_patch ->> 'zone'), ''), zone),
      capacity = coalesce((p_patch ->> 'capacity')::int, capacity), active = coalesce((p_patch ->> 'active')::boolean, active),
      assigned_waiter_id = case when p_patch ? 'assignedWaiterId' then (p_patch ->> 'assignedWaiterId')::uuid else assigned_waiter_id end
    where id = t.id returning * into t;
  exception when unique_violation then perform app.err('CONFLICT', 'An active table already has that label');
  end;
  perform app.audit(s, 'table.update', format('%s %s', t.label, p_patch::text));
  return app.table_json(t, true);
end $$;
