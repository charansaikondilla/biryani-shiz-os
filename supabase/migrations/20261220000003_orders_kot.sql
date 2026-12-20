-- 003 Orders, item snapshots, KOT, station routing, state transitions, floor.
set check_function_bodies = off;

create table public.token_counters (branch_id uuid not null references public.branches(id), business_date date not null, last int not null, primary key (branch_id, business_date));

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  session_id uuid references public.table_sessions(id),
  table_id uuid references public.restaurant_tables(id),
  source text not null check (source in ('dine_in','takeaway','kiosk','pickup')),
  token int not null,
  business_date date not null,
  status text not null default 'submitted' check (status in ('draft','submitted','accepted','preparing','ready','served','collected','closed','cancelled')),
  version int not null default 1,
  customer_name text,
  customer_auth_id uuid,
  created_by uuid references public.staff(id),
  prepaid boolean not null default false,
  invoice_id uuid,
  created_at timestamptz not null default now(),
  unique (branch_id, business_date, token)
);
create index orders_branch_status on public.orders (branch_id, status, created_at desc);
create index orders_session on public.orders (session_id);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  item_id uuid not null references public.menu_items(id),
  name text not null,
  qty int not null check (qty between 1 and 50),
  unit_price_paise bigint not null check (unit_price_paise >= 0), -- price snapshot
  tax_rate_bp int not null check (tax_rate_bp >= 0),             -- tax snapshot
  station text not null,
  note text not null default '',
  cancelled boolean not null default false,
  seq bigint generated always as identity,
  created_at timestamptz not null default now()
);
create index order_items_order on public.order_items (order_id, seq);

create table public.order_events (id bigint generated always as identity primary key, order_id uuid not null references public.orders(id), at timestamptz not null default now(), actor text not null, event text not null, detail text not null default '');

create table public.kot_tickets (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  order_id uuid not null references public.orders(id),
  revision int not null,
  station text not null,
  status text not null default 'queued' check (status in ('queued','accepted','preparing','ready','cancelled')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  unique (order_id, station, revision)
);
create index kot_branch_status on public.kot_tickets (branch_id, status, created_at);
create table public.kot_items (id uuid primary key default gen_random_uuid(), kot_id uuid not null references public.kot_tickets(id), name text not null, qty int not null, note text not null default '', cancelled boolean not null default false, seq bigint generated always as identity);

alter table public.token_counters enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_events enable row level security;
alter table public.kot_tickets enable row level security;
alter table public.kot_items enable row level security;
create policy staff_read_orders on public.orders for select to authenticated using (branch_id = (app.current_staff()).branch_id);
create policy staff_read_kots on public.kot_tickets for select to authenticated using (branch_id = (app.current_staff()).branch_id);

-- ---------- state machine ----------
create function app.can_order(p_from text, p_to text) returns boolean language sql immutable as $$
  select (p_from, p_to) in (('draft','submitted'),('draft','cancelled'),('submitted','accepted'),('submitted','cancelled'),('accepted','preparing'),('accepted','ready'),
    ('accepted','cancelled'),('preparing','ready'),('preparing','cancelled'),('ready','served'),('ready','collected'),('ready','preparing'),('served','closed'),
    ('served','preparing'),('collected','closed'))
$$;
create function app.can_kot(p_from text, p_to text) returns boolean language sql immutable as $$
  select (p_from, p_to) in (('queued','accepted'),('queued','preparing'),('queued','cancelled'),('accepted','preparing'),('accepted','cancelled'),('preparing','ready'),('preparing','cancelled'))
$$;

create function app.set_order(p_order_id uuid, p_target text, p_actor text) returns void language plpgsql as $$
declare cur text;
begin
  select status into cur from public.orders where id = p_order_id for update;
  if not app.can_order(cur, p_target) then perform app.err('INVALID_STATE', format('Order cannot move from %s to %s', cur, p_target)); end if;
  update public.orders set status = p_target, version = version + 1 where id = p_order_id;
  insert into public.order_events (order_id, actor, event) values (p_order_id, p_actor, p_target);
end $$;

create function app.next_token(p_branch uuid) returns int language sql as $$
  insert into public.token_counters (branch_id, business_date, last) values (p_branch, app.ist_date(), 101)
  on conflict (branch_id, business_date) do update set last = public.token_counters.last + 1 returning last
$$;

-- ---------- JSON views ----------
create function app.order_json(p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object('id', o.id, 'token', o.token, 'businessDate', o.business_date, 'source', o.source, 'status', o.status, 'version', o.version,
    'sessionId', o.session_id, 'tableId', o.table_id, 'tableLabel', t.label, 'customerName', o.customer_name, 'createdBy', st.name, 'createdAt', o.created_at,
    'invoiceId', (select i.id from public.invoices i where i.id = o.invoice_id and i.status <> 'voided'), 'prepaid', o.prepaid,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', oi.id, 'itemId', oi.item_id, 'name', oi.name, 'qty', oi.qty, 'unitPricePaise', oi.unit_price_paise,
      'taxRateBp', oi.tax_rate_bp, 'station', oi.station, 'note', oi.note, 'cancelled', oi.cancelled) order by oi.seq) from public.order_items oi where oi.order_id = o.id), '[]'))
  from public.orders o left join public.restaurant_tables t on t.id = o.table_id left join public.staff st on st.id = o.created_by
  where o.id = p_id
$$;

create function app.kot_json(p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object('id', k.id, 'orderId', k.order_id, 'token', o.token, 'tableLabel', t.label, 'source', o.source, 'revision', k.revision, 'station', k.station,
    'status', k.status, 'version', k.version, 'createdAt', k.created_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', ki.name, 'qty', ki.qty, 'note', ki.note, 'cancelled', ki.cancelled) order by ki.seq) from public.kot_items ki where ki.kot_id = k.id), '[]'))
  from public.kot_tickets k join public.orders o on o.id = k.order_id left join public.restaurant_tables t on t.id = o.table_id
  where k.id = p_id
$$;

-- ---------- order building ----------
create function app.insert_items(p_order uuid, p_branch uuid, p_items jsonb, p_menu_version int) returns uuid[] language plpgsql as $$
declare line jsonb; m public.menu_items; q int; ids uuid[] := '{}'; nid uuid;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform app.err('VALIDATION', 'Add at least one item'); end if;
  if jsonb_array_length(p_items) > 60 then perform app.err('VALIDATION', 'Too many lines'); end if;
  if p_menu_version is distinct from app.menu_version(p_branch) then perform app.err('PRICE_CHANGED', 'The menu was updated. Please review prices and confirm again.'); end if;
  for line in select * from jsonb_array_elements(p_items) loop
    select * into m from public.menu_items where id = (line ->> 'itemId')::uuid and branch_id = p_branch and published;
    if not found then perform app.err('VALIDATION', 'Item no longer on the menu'); end if;
    if not m.available then perform app.err('VALIDATION', format('%s is sold out', m.name)); end if;
    q := (line ->> 'qty')::int;
    if q is null or q < 1 or q > 50 then perform app.err('VALIDATION', 'Quantity must be 1–50'); end if;
    insert into public.order_items (order_id, item_id, name, qty, unit_price_paise, tax_rate_bp, station, note)
    values (p_order, m.id, m.name, q, m.price_paise, m.tax_rate_bp, m.station, left(coalesce(line ->> 'note', ''), 140)) returning id into nid;
    ids := ids || nid;
  end loop;
  return ids;
end $$;

create function app.create_kots(p_order uuid, p_new uuid[], p_cancelled uuid[]) returns void language plpgsql as $$
declare st text; kid uuid; rev int; b uuid;
begin
  select branch_id into b from public.orders where id = p_order;
  for st in select distinct station from public.order_items where id = any(coalesce(p_new, '{}') || coalesce(p_cancelled, '{}')) order by 1 loop
    select coalesce(max(revision), 0) + 1 into rev from public.kot_tickets where order_id = p_order and station = st;
    insert into public.kot_tickets (branch_id, order_id, revision, station) values (b, p_order, rev, st) returning id into kid;
    insert into public.kot_items (kot_id, name, qty, note, cancelled)
      select kid, name, qty, case when id = any(coalesce(p_cancelled, '{}')) then 'CANCELLED' else note end, id = any(coalesce(p_cancelled, '{}'))
      from public.order_items where station = st and id = any(coalesce(p_new, '{}') || coalesce(p_cancelled, '{}')) order by seq;
    insert into public.print_jobs (branch_id, kind, ref_id, copies) values (b, 'kot', kid, 0);
  end loop;
end $$;

create function app.accept_internal(p_order uuid, p_actor text) returns void language plpgsql as $$
begin
  perform app.set_order(p_order, 'accepted', p_actor);
  perform app.create_kots(p_order, (select array_agg(id order by seq) from public.order_items where order_id = p_order and not cancelled), '{}');
end $$;

create function app.recompute_order(p_order uuid) returns void language plpgsql as $$
declare st text; n int; n_ready int; n_prog int;
begin
  select status into st from public.orders where id = p_order for update;
  select count(*), count(*) filter (where k.status = 'ready'), count(*) filter (where k.status in ('preparing','ready'))
    into n, n_ready, n_prog
  from public.kot_tickets k where k.order_id = p_order and k.status <> 'cancelled' and exists (select 1 from public.kot_items ki where ki.kot_id = k.id and not ki.cancelled);
  if n = 0 then return; end if;
  if n_ready = n then
    if app.can_order(st, 'ready') then perform app.set_order(p_order, 'ready', 'kitchen'); end if;
  elsif n_prog > 0 and st = 'accepted' then
    perform app.set_order(p_order, 'preparing', 'kitchen');
  end if;
end $$;

-- ---------- floor ----------
create function app.floor_table_json(t public.restaurant_tables) returns jsonb language plpgsql stable as $$
declare s public.table_sessions; state text; cnt int := 0; pending bigint := 0;
begin
  if not t.active then
    state := 'inactive';
  else
    select * into s from public.table_sessions where table_id = t.id and status = 'open';
    if s.id is null then
      state := case when t.needs_cleaning then 'cleaning' else 'available' end;
    else
      select count(*) filter (where o.status not in ('closed','cancelled')) into cnt from public.orders o where o.session_id = s.id;
      select coalesce(sum(i.total_paise - app.paid_for(i.id)), 0) into pending
        from public.orders o join public.invoices i on i.id = o.invoice_id where o.session_id = s.id and i.status = 'finalized' and i.settlement <> 'settled';
      state := case
        when exists (select 1 from public.orders o join public.invoices i on i.id = o.invoice_id where o.session_id = s.id and i.status = 'finalized' and i.settlement <> 'settled') then 'billing'
        when exists (select 1 from public.orders o where o.session_id = s.id and o.status = 'ready') then 'ready'
        when exists (select 1 from public.orders o where o.session_id = s.id and o.status in ('submitted','accepted','preparing')) then 'preparing'
        else 'occupied' end;
    end if;
  end if;
  return app.table_json(t, false) || jsonb_build_object('state', state, 'openOrderCount', cnt, 'pendingTotalPaise', pending,
    'session', case when s.id is null then null else jsonb_build_object('id', s.id, 'tableId', s.table_id, 'status', s.status, 'openedAt', s.opened_at,
      'openedBy', (select name from public.staff where id = s.opened_by)) end);
end $$;

create function public.api_floor() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('floor.view');
begin
  return coalesce((select jsonb_agg(app.floor_table_json(t) order by t.created_at, t.label) from public.restaurant_tables t where t.branch_id = s.branch_id), '[]');
end $$;

create function public.api_open_table(p_table_id uuid, p_request_id text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('table.open'); t public.restaurant_tables; prior jsonb; body jsonb := jsonb_build_object('t', p_table_id);
begin
  prior := app.idem_get(s.id::text, 'open_table', p_request_id, body);
  if prior is not null then
    select * into t from public.restaurant_tables where id = p_table_id;
    return app.floor_table_json(t);
  end if;
  select * into t from public.restaurant_tables where id = p_table_id and branch_id = s.branch_id for update;
  if not found then perform app.err('NOT_FOUND', 'Table not found'); end if;
  if not t.active then perform app.err('INVALID_STATE', 'Table is inactive'); end if;
  begin
    insert into public.table_sessions (branch_id, table_id, opened_by) values (s.branch_id, t.id, s.id);
  exception when unique_violation then perform app.err('CONFLICT', format('%s already has an open session', t.label));
  end;
  update public.restaurant_tables set needs_cleaning = false where id = t.id returning * into t;
  perform app.audit(s, 'table.open', t.label);
  perform app.idem_put(s.id::text, 'open_table', p_request_id, body, '{}'::jsonb);
  return app.floor_table_json(t);
end $$;

create function public.api_close_table_session(p_session_id uuid) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('table.close'); ts public.table_sessions; lbl text;
begin
  select * into ts from public.table_sessions where id = p_session_id and branch_id = s.branch_id and status = 'open' for update;
  if not found then perform app.err('NOT_FOUND', 'Session not open'); end if;
  if exists (select 1 from public.orders where session_id = ts.id and status not in ('closed','cancelled')) then
    perform app.err('INVALID_STATE', 'Settle or cancel all orders before closing the table');
  end if;
  update public.table_sessions set status = 'closed', closed_at = now() where id = ts.id;
  update public.restaurant_tables set needs_cleaning = true where id = ts.table_id returning label into lbl;
  perform app.audit(s, 'table.close', lbl);
end $$;

create function public.api_mark_table_clean(p_table_id uuid) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('table.open'); lbl text;
begin
  update public.restaurant_tables set needs_cleaning = false where id = p_table_id and branch_id = s.branch_id returning label into lbl;
  if lbl is null then perform app.err('NOT_FOUND', 'Table not found'); end if;
  perform app.audit(s, 'table.cleaned', lbl);
end $$;

-- ---------- orders ----------
create function public.api_submit_public_order(p_source text, p_table_code text, p_items jsonb, p_menu_version int, p_customer_name text, p_request_id text)
returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare b uuid := app.default_branch(); t public.restaurant_tables; sess uuid; oid uuid; prior jsonb; nm text := left(trim(coalesce(p_customer_name, '')), 60);
  body jsonb := jsonb_build_object('s', p_source, 't', p_table_code, 'i', p_items, 'v', p_menu_version, 'n', p_customer_name);
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Session required'); end if;
  perform app.rate_limit('order:' || auth.uid()::text, 15, interval '10 minutes');
  prior := app.idem_get(auth.uid()::text, 'public_order', p_request_id, body);
  if prior is not null then return app.order_json((prior ->> 'id')::uuid); end if;
  if nm = '' then perform app.err('VALIDATION', 'Please enter your name'); end if;
  if p_source = 'dine_in' then
    select * into t from public.restaurant_tables where code = p_table_code;
    if not found or not t.active then perform app.err('INVALID_STATE', 'This table is not taking orders'); end if;
    b := t.branch_id;
    select id into sess from public.table_sessions where table_id = t.id and status = 'open';
    if sess is null then perform app.err('INVALID_STATE', 'Please ask a waiter to open your table first'); end if;
  elsif p_source not in ('kiosk','pickup') then
    perform app.err('VALIDATION', 'Unsupported order type');
  end if;
  insert into public.orders (branch_id, session_id, table_id, source, token, business_date, customer_name, customer_auth_id, prepaid)
  values (b, sess, t.id, p_source, app.next_token(b), app.ist_date(), nm, auth.uid(), p_source <> 'dine_in') returning id into oid;
  perform app.insert_items(oid, b, p_items, p_menu_version);
  if p_source <> 'dine_in' then perform app.finalize_core(oid, null, null, null); end if;
  perform app.audit_label('customer', 'order.submit', format('Token %s (%s)', (select token from public.orders where id = oid), p_source));
  perform app.idem_put(auth.uid()::text, 'public_order', p_request_id, body, jsonb_build_object('id', oid));
  return app.order_json(oid);
end $$;

create function public.api_public_order(p_order_id uuid) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
begin
  if not exists (select 1 from public.orders o where o.id = p_order_id and (o.customer_auth_id = auth.uid() or o.branch_id = (app.current_staff()).branch_id)) then
    return null;
  end if;
  return app.order_json(p_order_id);
end $$;

create function public.api_submit_staff_order(p_session_id uuid, p_source text, p_items jsonb, p_menu_version int, p_customer_name text, p_request_id text)
returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('order.create'); ts public.table_sessions; oid uuid; ids uuid[]; prior jsonb; st text;
  body jsonb := jsonb_build_object('s', p_session_id, 'src', p_source, 'i', p_items, 'v', p_menu_version, 'n', p_customer_name);
begin
  prior := app.idem_get(s.id::text, 'staff_order', p_request_id, body);
  if prior is not null then return app.order_json((prior ->> 'id')::uuid); end if;
  if p_source = 'dine_in' then
    if s.role not in ('owner','manager','waiter') then perform app.err('FORBIDDEN', 'Only floor staff take dine-in orders'); end if;
    select * into ts from public.table_sessions where id = p_session_id and branch_id = s.branch_id and status = 'open' for update;
    if not found then perform app.err('INVALID_STATE', 'Open the table first'); end if;
    select id, status into oid, st from public.orders
      where session_id = ts.id and invoice_id is null and status not in ('closed','cancelled','submitted') order by created_at limit 1 for update;
    if oid is not null then
      ids := app.insert_items(oid, s.branch_id, p_items, p_menu_version);
      if st in ('ready','served') then perform app.set_order(oid, 'preparing', s.name);
      else update public.orders set version = version + 1 where id = oid; end if;
      perform app.create_kots(oid, ids, '{}');
      perform app.audit(s, 'order.add_items', format('Token %s: +%s line(s)', (select token from public.orders where id = oid), array_length(ids, 1)));
    else
      insert into public.orders (branch_id, session_id, table_id, source, token, business_date, created_by)
      values (s.branch_id, ts.id, ts.table_id, 'dine_in', app.next_token(s.branch_id), app.ist_date(), s.id) returning id into oid;
      perform app.insert_items(oid, s.branch_id, p_items, p_menu_version);
      perform app.accept_internal(oid, s.name);
      perform app.audit(s, 'order.accept', format('Token %s', (select token from public.orders where id = oid)));
    end if;
  elsif p_source in ('takeaway','pickup') then
    insert into public.orders (branch_id, source, token, business_date, customer_name, created_by)
    values (s.branch_id, p_source, app.next_token(s.branch_id), app.ist_date(), nullif(left(trim(coalesce(p_customer_name, '')), 60), ''), s.id) returning id into oid;
    perform app.insert_items(oid, s.branch_id, p_items, p_menu_version);
    perform app.accept_internal(oid, s.name);
    perform app.audit(s, 'order.accept', format('Token %s', (select token from public.orders where id = oid)));
  else
    perform app.err('VALIDATION', 'Unsupported order type');
  end if;
  perform app.idem_put(s.id::text, 'staff_order', p_request_id, body, jsonb_build_object('id', oid));
  return app.order_json(oid);
end $$;

create function public.api_list_orders(p_statuses text[] default null, p_sources text[] default null, p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.current_staff();
begin
  if s.id is null then perform app.err('UNAUTHORIZED', 'Please sign in'); end if;
  return coalesce((select jsonb_agg(app.order_json(o.id) order by o.created_at desc) from (
    select id, created_at from public.orders
    where branch_id = s.branch_id and (p_statuses is null or status = any(p_statuses)) and (p_sources is null or source = any(p_sources))
      and (p_date is null or business_date = p_date) and (p_date is not null or created_at > now() - interval '2 days' or status not in ('closed','cancelled'))
    order by created_at desc limit 300) o), '[]');
end $$;

create function public.api_accept_order(p_order_id uuid, p_expected_version int) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('order.accept'); o public.orders;
begin
  select * into o from public.orders where id = p_order_id and branch_id = s.branch_id for update;
  if not found then perform app.err('NOT_FOUND', 'Order not found'); end if;
  if o.version <> p_expected_version then perform app.err('CONFLICT', 'Order changed — refresh and try again'); end if;
  if o.prepaid and not exists (select 1 from public.invoices where id = o.invoice_id and settlement = 'settled') then
    perform app.err('PAYMENT_PENDING', 'Prepaid order is awaiting verified payment');
  end if;
  perform app.accept_internal(o.id, s.name);
  perform app.audit(s, 'order.accept', format('Token %s', o.token));
  return app.order_json(o.id);
end $$;

create function public.api_set_order_status(p_order_id uuid, p_target text, p_expected_version int, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff; o public.orders; perm text;
begin
  perm := case p_target when 'served' then 'order.serve' when 'collected' then 'order.collect' when 'cancelled' then 'order.cancel_item' end;
  if perm is null then perform app.err('INVALID_STATE', 'This status is set automatically'); end if;
  s := app.require(perm);
  select * into o from public.orders where id = p_order_id and branch_id = s.branch_id for update;
  if not found then perform app.err('NOT_FOUND', 'Order not found'); end if;
  if o.version <> p_expected_version then perform app.err('CONFLICT', 'Order changed — refresh and try again'); end if;
  if p_target = 'cancelled' then
    if coalesce(trim(p_reason), '') = '' then perform app.err('VALIDATION', 'A reason is required'); end if;
    if o.invoice_id is not null and app.paid_for(o.invoice_id) > 0 then perform app.err('INVALID_STATE', 'Refund payments before cancelling'); end if;
    perform app.set_order(o.id, 'cancelled', s.name);
    update public.kot_tickets set status = 'cancelled', version = version + 1 where order_id = o.id and status in ('queued','accepted','preparing');
    update public.vouchers set status = 'issued' where id = (select voucher_id from public.invoices where id = o.invoice_id) and status = 'reserved';
    update public.invoices set status = 'voided' where id = o.invoice_id and status = 'finalized';
    perform app.audit(s, 'order.cancel', format('Token %s: %s', o.token, p_reason));
  else
    perform app.set_order(o.id, p_target, s.name);
    perform app.audit(s, 'order.' || p_target, format('Token %s', o.token));
    perform app.maybe_close(o.id);
  end if;
  return app.order_json(o.id);
end $$;

create function public.api_cancel_order_item(p_order_id uuid, p_order_item_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('order.cancel_item'); o public.orders; it public.order_items;
begin
  if coalesce(trim(p_reason), '') = '' then perform app.err('VALIDATION', 'A reason is required'); end if;
  select * into o from public.orders where id = p_order_id and branch_id = s.branch_id for update;
  if not found then perform app.err('NOT_FOUND', 'Order not found'); end if;
  if o.invoice_id is not null and exists (select 1 from public.invoices where id = o.invoice_id and status <> 'voided') then perform app.err('INVALID_STATE', 'Bill already finalized — use a refund instead'); end if;
  select * into it from public.order_items where id = p_order_item_id and order_id = o.id for update;
  if not found or it.cancelled then perform app.err('INVALID_STATE', 'Item already cancelled'); end if;
  update public.order_items set cancelled = true where id = it.id;
  update public.orders set version = version + 1 where id = o.id;
  if o.status <> 'submitted' then perform app.create_kots(o.id, '{}', array[it.id]); end if;
  if not exists (select 1 from public.order_items where order_id = o.id and not cancelled) then perform app.set_order(o.id, 'cancelled', s.name);
  else perform app.recompute_order(o.id); end if;
  perform app.audit(s, 'order.cancel_item', format('Token %s: %s — %s', o.token, it.name, p_reason));
  return app.order_json(o.id);
end $$;

-- ---------- kitchen ----------
create function public.api_list_kots(p_active boolean) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('kot.view');
begin
  return coalesce((select jsonb_agg(app.kot_json(k.id) order by k.created_at) from public.kot_tickets k
    where k.branch_id = s.branch_id and (case when p_active then k.status in ('queued','accepted','preparing') else app.ist_date(k.created_at) = app.ist_date() end)), '[]');
end $$;

create function public.api_transition_kot(p_kot_id uuid, p_target text, p_expected_version int) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('kot.transition'); k public.kot_tickets;
begin
  select * into k from public.kot_tickets where id = p_kot_id and branch_id = s.branch_id for update;
  if not found then perform app.err('NOT_FOUND', 'Ticket not found'); end if;
  if k.version <> p_expected_version then perform app.err('CONFLICT', 'Ticket changed — refreshed'); end if;
  if not app.can_kot(k.status, p_target) then perform app.err('INVALID_STATE', format('Ticket cannot move from %s to %s', k.status, p_target)); end if;
  update public.kot_tickets set status = p_target, version = version + 1 where id = k.id;
  perform app.recompute_order(k.order_id);
  perform app.audit(s, 'kot.' || p_target, format('Token %s %s r%s', (select token from public.orders where id = k.order_id), k.station, k.revision));
  return app.kot_json(k.id);
end $$;

-- TV board: tokens only, no personal data.
create function public.api_token_board() returns jsonb language sql stable security definer set search_path = public, app, pg_temp as $$
  select jsonb_build_object(
    'preparing', coalesce((select jsonb_agg(token order by token) from public.orders where branch_id = app.default_branch() and business_date = app.ist_date() and status in ('accepted','preparing')), '[]'),
    'ready', coalesce((select jsonb_agg(token order by token) from public.orders where branch_id = app.default_branch() and business_date = app.ist_date() and status = 'ready'), '[]'))
$$;
