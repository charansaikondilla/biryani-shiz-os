-- 008 Scalability and security hardening.
set check_function_bodies = off;
-- Enforced by tests/db.test.ts "Security & scalability gates": every FK indexed, RLS on every table, pinned search_path,
-- anon allow-list, no direct writes for client roles, service functions not callable by signed-in users.

-- ============================================================================================
-- 1. Indexes
-- ============================================================================================
-- 1a. Every foreign key gets a covering index (joins, ON DELETE checks and per-parent lookups stay O(log n)).
create index if not exists approval_requests_approved_by_fk_idx on public.approval_requests (approved_by);
create index if not exists approval_requests_branch_id_fk_idx on public.approval_requests (branch_id);
create index if not exists approval_requests_requested_by_fk_idx on public.approval_requests (requested_by);
create index if not exists attendance_shift_id_fk_idx on public.attendance (shift_id);
create index if not exists attendance_staff_id_fk_idx on public.attendance (staff_id);
create index if not exists audit_logs_actor_staff_id_fk_idx on public.audit_logs (actor_staff_id);
create index if not exists branches_restaurant_id_fk_idx on public.branches (restaurant_id);
create index if not exists campaigns_created_by_fk_idx on public.campaigns (created_by);
create index if not exists cash_movements_by_staff_fk_idx on public.cash_movements (by_staff);
create index if not exists cash_movements_cash_session_id_fk_idx on public.cash_movements (cash_session_id);
create index if not exists cash_sessions_closed_by_fk_idx on public.cash_sessions (closed_by);
create index if not exists cash_sessions_opened_by_fk_idx on public.cash_sessions (opened_by);
create index if not exists claim_tokens_used_by_fk_idx on public.claim_tokens (used_by);
create index if not exists customers_restaurant_id_fk_idx on public.customers (restaurant_id);
create index if not exists device_tokens_member_id_fk_idx on public.device_tokens (member_id);
create index if not exists devices_branch_id_fk_idx on public.devices (branch_id);
create index if not exists expenses_branch_id_fk_idx on public.expenses (branch_id);
create index if not exists expenses_created_by_fk_idx on public.expenses (created_by);
create index if not exists invoice_items_invoice_id_fk_idx on public.invoice_items (invoice_id);
create index if not exists invoice_items_order_item_id_fk_idx on public.invoice_items (order_item_id);
create index if not exists invoices_created_by_fk_idx on public.invoices (created_by);
create index if not exists invoices_member_id_fk_idx on public.invoices (member_id);
create index if not exists invoices_voucher_id_fk_idx on public.invoices (voucher_id);
create index if not exists kot_items_kot_id_fk_idx on public.kot_items (kot_id);
create index if not exists memberships_customer_id_fk_idx on public.memberships (customer_id);
create index if not exists memberships_restaurant_id_fk_idx on public.memberships (restaurant_id);
create index if not exists menu_categories_branch_id_fk_idx on public.menu_categories (branch_id);
create index if not exists menu_items_category_id_fk_idx on public.menu_items (category_id);
create index if not exists notification_jobs_member_id_fk_idx on public.notification_jobs (member_id);
create index if not exists order_events_order_id_fk_idx on public.order_events (order_id);
create index if not exists order_items_item_id_fk_idx on public.order_items (item_id);
create index if not exists orders_created_by_fk_idx on public.orders (created_by);
create index if not exists orders_invoice_id_fk_idx on public.orders (invoice_id);
create index if not exists orders_table_id_fk_idx on public.orders (table_id);
create index if not exists payment_allocations_invoice_id_fk_idx on public.payment_allocations (invoice_id);
create index if not exists payments_branch_id_fk_idx on public.payments (branch_id);
create index if not exists payments_created_by_fk_idx on public.payments (created_by);
create index if not exists price_versions_branch_id_fk_idx on public.price_versions (branch_id);
create index if not exists print_jobs_created_by_fk_idx on public.print_jobs (created_by);
create index if not exists recipes_ingredient_id_fk_idx on public.recipes (ingredient_id);
create index if not exists redemptions_invoice_id_fk_idx on public.redemptions (invoice_id);
create index if not exists refunds_approved_by_fk_idx on public.refunds (approved_by);
create index if not exists refunds_payment_id_fk_idx on public.refunds (payment_id);
create index if not exists restaurant_tables_assigned_waiter_id_fk_idx on public.restaurant_tables (assigned_waiter_id);
create index if not exists reward_rules_created_by_fk_idx on public.reward_rules (created_by);
create index if not exists reward_rules_restaurant_id_fk_idx on public.reward_rules (restaurant_id);
create index if not exists role_permissions_permission_fk_idx on public.role_permissions (permission);
create index if not exists shifts_branch_id_fk_idx on public.shifts (branch_id);
create index if not exists staff_branch_id_fk_idx on public.staff (branch_id);
create index if not exists staff_role_fk_idx on public.staff (role);
create index if not exists staff_roles_role_fk_idx on public.staff_roles (role);
create index if not exists stamp_ledger_rule_version_fk_idx on public.stamp_ledger (rule_version);
create index if not exists stock_movements_branch_id_fk_idx on public.stock_movements (branch_id);
create index if not exists stock_movements_by_staff_fk_idx on public.stock_movements (by_staff);
create index if not exists stock_movements_ingredient_id_fk_idx on public.stock_movements (ingredient_id);
create index if not exists table_assignments_staff_id_fk_idx on public.table_assignments (staff_id);
create index if not exists table_sessions_branch_id_fk_idx on public.table_sessions (branch_id);
create index if not exists table_sessions_opened_by_fk_idx on public.table_sessions (opened_by);
create index if not exists variants_item_id_fk_idx on public.variants (item_id);
create index if not exists vouchers_redeemed_invoice_id_fk_idx on public.vouchers (redeemed_invoice_id);
create index if not exists vouchers_rule_version_fk_idx on public.vouchers (rule_version);

-- 1b. Hot-path composite indexes for the queries the screens run every few seconds.
create index if not exists orders_branch_date_status_idx on public.orders (branch_id, business_date, status);        -- token board, today's orders
create index if not exists orders_customer_idx on public.orders (customer_auth_id) where customer_auth_id is not null; -- customer order lookup
create index if not exists kot_branch_created_idx on public.kot_tickets (branch_id, created_at desc);                 -- kitchen history
create index if not exists invoices_branch_settled_idx on public.invoices (branch_id, settled_at) where settlement = 'settled'; -- reports (range scan)
create index if not exists invoices_member_created_idx on public.invoices (member_id, created_at desc) where member_id is not null;
create index if not exists stamp_ledger_paid_date_idx on public.stamp_ledger (paid_date, member_id);                  -- month-end aggregation
create index if not exists vouchers_member_status_idx on public.vouchers (member_id, status, expires_at);
create index if not exists vouchers_status_expiry_idx on public.vouchers (expires_at) where status = 'issued';
create index if not exists memberships_created_idx on public.memberships (created_at desc);
create index if not exists customers_name_idx on public.customers (lower(name) text_pattern_ops);                   -- member search by prefix
create index if not exists notification_jobs_member_cat_idx on public.notification_jobs (member_id, category, sent_at desc);
create index if not exists print_jobs_kind_ref_idx on public.print_jobs (kind, ref_id);
create index if not exists idempotency_created_idx on public.idempotency_keys (created_at);
create index if not exists rate_limits_window_idx on app.rate_limits (window_start);

-- ============================================================================================
-- 2. Query rewrites: sargable time ranges, set-based batch jobs, pagination
-- ============================================================================================
create or replace function public.api_report(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('reports.view'); owner boolean := s.role = 'owner'; r jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then perform app.err('VALIDATION', 'Invalid date range'); end if;
  with inv as (
    select * from public.invoices where branch_id = s.branch_id and status = 'finalized' and settlement = 'settled'
      and settled_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and settled_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
  ), lines as (
    select ii.name, ii.qty, ii.total_paise - ii.tax_paise as rev, coalesce(mi.cost_paise, 0) * ii.qty as cost
    from inv join public.invoice_items ii on ii.invoice_id = inv.id join public.order_items oi on oi.id = ii.order_item_id left join public.menu_items mi on mi.id = oi.item_id
  ), refunds as (select coalesce(sum(p.refunded_paise), 0) as v from public.payments p join inv on inv.id = p.invoice_id)
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'grossSalesPaise', coalesce((select sum(subtotal_paise) from inv), 0),
    'discountsPaise', coalesce((select sum(discount_paise) from inv), 0),
    'taxPaise', coalesce((select sum(tax_paise) from inv), 0),
    'refundsPaise', (select v from refunds),
    'netSalesPaise', coalesce((select sum(subtotal_paise - discount_paise) from inv), 0) - (select v from refunds),
    'orders', (select count(*) from inv),
    'paymentMix', coalesce((select jsonb_object_agg(method, amt) from (select p.method, sum(p.amount_paise) amt from public.payments p join inv on inv.id = p.invoice_id where p.status in ('verified','partially_refunded','refunded') group by p.method) x), '{}'),
    'topItems', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'qty', q, 'revenuePaise', rv, 'costPaise', case when owner then c else 0 end) order by rv desc) from (select name, sum(qty) q, sum(rev) rv, sum(cost) c from lines group by name order by sum(rev) desc limit 10) t), '[]'),
    'foodCostPaise', case when owner then coalesce((select sum(cost) from lines), 0) else 0 end,
    'members', (select count(*) from public.memberships where auth_user_id is not null or deleted_at is null),
    'repeatMembers', (select count(*) from (select member_id from public.stamp_ledger group by member_id having sum(delta) >= 2) x),
    'vouchersOutstanding', (select count(*) from public.vouchers where status = 'issued' and expires_at > now()),
    'vouchersRedeemed', (select count(*) from public.vouchers where status = 'redeemed'),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'salesPaise', amt, 'orders', n) order by d) from (select app.ist_date(settled_at) d, sum(total_paise) amt, count(*) n from inv group by 1) x), '[]')
  ) into r;
  return r;
end $$;

-- Kitchen history: range on created_at (uses kot_branch_created_idx) instead of a function on the column.
create or replace function public.api_list_kots(p_active boolean) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('kot.view'); day_start timestamptz := (app.ist_date()::timestamp at time zone 'Asia/Kolkata');
begin
  return coalesce((select jsonb_agg(app.kot_json(k.id) order by k.created_at) from (
    select id, created_at from public.kot_tickets
    where branch_id = s.branch_id and (case when p_active then status in ('queued','accepted','preparing') else created_at >= day_start end)
    order by created_at limit 500) k), '[]');
end $$;

-- Month-end rewards as ONE set-based statement (was a per-member loop): scales to 100k+ members in a single pass.
create or replace function app.issue_monthly_rewards(p_month text, p_actor text) returns int language plpgsql as $$
declare rule public.reward_rules; n int; m_start date; m_end date;
begin
  if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then perform app.err('VALIDATION', 'Month must be YYYY-MM'); end if;
  if p_month >= to_char(app.ist_date(), 'YYYY-MM') then perform app.err('INVALID_STATE', 'Month has not closed yet (IST)'); end if;
  m_start := (p_month || '-01')::date; m_end := (m_start + interval '1 month')::date;
  rule := app.rule_at(((p_month || '-28')::date)::timestamp at time zone 'Asia/Kolkata');
  perform pg_advisory_xact_lock(hashtext('monthly-rewards|' || p_month));
  with per_invoice as (
    select member_id, invoice_id from public.stamp_ledger where paid_date >= m_start and paid_date < m_end
    group by member_id, invoice_id having sum(delta) > 0
  ), eligible as (
    select pi.member_id from per_invoice pi join public.memberships m on m.id = pi.member_id and m.deleted_at is null
    group by pi.member_id having count(*) >= rule.visits_required
  ), ins as (
    insert into public.vouchers (member_id, rule_version, month, item_name, expires_at)
    select member_id, rule.version, p_month, rule.reward_item_name, now() + make_interval(days => rule.voucher_valid_days) from eligible
    on conflict (member_id, rule_version, month) do nothing
    returning id, member_id, expires_at
  ), inbox as (
    insert into public.inbox_messages (member_id, kind, title, body)
    select member_id, 'monthly_reward', 'Your free biryani is here 🎉',
      format('You earned a free %s for %s. Valid %s days — show your card at checkout.', rule.reward_item_name, p_month, rule.voucher_valid_days) from ins
    returning 1
  ), jobs as (
    insert into public.notification_jobs (member_id, kind, category, title, body, dedupe_key, due_at, next_attempt_at)
    select member_id, 'monthly_reward', 'transactional', 'Your free biryani is here 🎉', format('Free %s unlocked for %s', rule.reward_item_name, p_month), 'reward:' || id, now(), now() from ins
    union all
    select member_id, 'voucher_expiry', 'transactional', 'Your free biryani expires soon', 'Use your voucher in the next 3 days.', 'expiry:' || id,
      greatest(now(), expires_at - interval '3 days'), greatest(now(), expires_at - interval '3 days') from ins
    on conflict (dedupe_key) do nothing returning 1
  )
  select count(*) into n from ins;
  perform app.audit_label(p_actor, 'rewards.issue_monthly', format('%s: %s voucher(s)', p_month, n));
  return n;
end $$;

-- Campaigns as one set-based insert with the weekly cap computed by aggregation (was a per-member loop).
create or replace function public.api_schedule_campaign(p_title text, p_body text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('campaigns.manage'); cid uuid; q int := 0; total int; ist time := (now() at time zone 'Asia/Kolkata')::time;
  t text := left(trim(coalesce(p_title, '')), 60); b text := left(trim(coalesce(p_body, '')), 200);
begin
  if t = '' or b = '' then perform app.err('VALIDATION', 'Title and message required'); end if;
  perform app.rate_limit('campaign:' || s.branch_id::text, 10, interval '1 day');
  insert into public.campaigns (title, body, created_by) values (t, b, s.id) returning id into cid;
  select count(*) into total from public.memberships where deleted_at is null;
  if ist >= time '11:30' and ist < time '19:00' then
    with recent as (
      select member_id, count(*) c from public.notification_jobs
      where category = 'marketing' and status in ('succeeded','leased') and coalesce(sent_at, now()) > now() - interval '7 days' group by member_id
    ), ins as (
      insert into public.notification_jobs (member_id, kind, category, title, body, dedupe_key, due_at, next_attempt_at)
      select m.id, 'campaign', 'marketing', t, b, 'campaign:' || cid || ':' || m.id, now(), now()
      from public.memberships m left join recent r on r.member_id = m.id
      where m.marketing_consent and m.deleted_at is null and coalesce(r.c, 0) < 2
      on conflict (dedupe_key) do nothing returning 1
    ) select count(*) into q from ins;
  end if;
  update public.campaigns set queued = q, skipped = total - q where id = cid;
  perform app.audit(s, 'campaign.send', format('%s: %s queued, %s skipped', t, q, total - q));
  return jsonb_build_object('queued', q, 'skipped', total - q);
end $$;

-- Member list: server-side search + pagination (was: up to 1000 rows, each with sub-queries).
drop function if exists public.api_list_members();
create function public.api_list_members(p_search text default null, p_limit int default 50, p_offset int default 0) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('members.view'); term text := nullif(lower(trim(coalesce(p_search, ''))), '');
begin
  return coalesce((select jsonb_agg(app.member_json(x.id) order by x.created_at desc) from (
    select m.id, m.created_at from public.memberships m join public.customers c on c.id = m.customer_id
    where m.deleted_at is null and (term is null or lower(c.name) like term || '%' or lower(m.member_code) = term or lower(m.member_code) like term || '%')
    order by m.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)) x), '[]');
end $$;

-- ============================================================================================
-- 3. Privacy: right to deletion (financial records retained, personal data erased)
-- ============================================================================================
alter table public.customers alter column phone drop not null;
alter table public.customers drop constraint if exists customers_phone_check;
alter table public.customers add constraint customers_phone_check check (phone is null or phone ~ '^[6-9][0-9]{9}$');
alter table public.customers drop constraint if exists customers_name_check;
alter table public.customers add constraint customers_name_check check (length(name) between 2 and 60);
alter table public.memberships add column if not exists deleted_at timestamptz;

create function app.erase_member(p_member uuid) returns void language plpgsql as $$
declare mem public.memberships;
begin
  select * into mem from public.memberships where id = p_member for update;
  if mem.id is null or mem.deleted_at is not null then perform app.err('NOT_FOUND', 'Member not found'); end if;
  update public.customers set name = 'Deleted member', phone = null where id = mem.customer_id;
  -- The member code is retired too, so a printed card or QR can no longer be used for discounts or lookups.
  update public.memberships set auth_user_id = null, marketing_consent = false, deleted_at = now(), member_code = 'ERASED-' || app.random_code(10),
    recovery_hash = app.sha256_hex('erased:' || mem.id || ':' || app.random_code(32)) where id = mem.id;
  update public.device_tokens set revoked_at = now() where member_id = mem.id and revoked_at is null;
  update public.notification_jobs set status = 'dead_letter', last_error = 'member erased' where member_id = mem.id and status in ('queued','retry_wait','leased');
  update public.vouchers set status = 'revoked' where member_id = mem.id and status in ('issued','reserved');
  delete from public.inbox_messages where member_id = mem.id;
end $$;

-- Customer, on their own device.
create function public.api_delete_my_data(p_confirm text) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare mem public.memberships := app.current_member();
begin
  if mem.id is null then perform app.err('UNAUTHORIZED', 'Not signed in'); end if;
  if p_confirm is distinct from 'DELETE' then perform app.err('VALIDATION', 'Type DELETE to confirm'); end if;
  perform app.erase_member(mem.id);
  perform app.audit_label('customer', 'privacy.erase_self', mem.member_code);
end $$;

-- Owner, for a counter request (staff must verify the person first; audited).
create function public.api_staff_erase_member(p_member_code text, p_reason text) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('staff.manage'); mem public.memberships;
begin
  if coalesce(trim(p_reason), '') = '' then perform app.err('VALIDATION', 'Reason required'); end if;
  select * into mem from public.memberships where member_code = upper(trim(p_member_code));
  if not found then perform app.err('NOT_FOUND', 'Member not found'); end if;
  perform app.erase_member(mem.id);
  perform app.audit(s, 'privacy.erase_member', format('%s — %s', mem.member_code, p_reason));
end $$;

-- Erased members cannot be looked up or credited.
create or replace function app.current_member() returns public.memberships language sql stable as $$
  select * from public.memberships where auth_user_id = auth.uid() and auth.uid() is not null and deleted_at is null limit 1
$$;

-- ============================================================================================
-- 4. Resource limits and retention
-- ============================================================================================
do $$
begin
  -- Bound every client request so one slow query cannot exhaust the connection pool.
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'alter role anon set statement_timeout = ''3s'''; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'alter role authenticated set statement_timeout = ''8s'''; end if;
end $$;

create or replace function app.retention() returns void language sql as $$
  delete from public.idempotency_keys where created_at < now() - interval '30 days';
  delete from app.rate_limits where window_start < now() - interval '1 day';
  update public.vouchers set status = 'expired' where status = 'issued' and expires_at < now();
  update public.vouchers set status = 'issued' where status = 'reserved' and not exists (select 1 from public.invoices i where i.voucher_id = vouchers.id and i.status = 'finalized');
  delete from public.notification_jobs where status in ('succeeded','dead_letter') and created_at < now() - interval '60 days';
  delete from public.print_jobs where status in ('printed','needs_review','failed') and created_at < now() - interval '90 days';
  delete from public.inbox_messages where read_at is not null and at < now() - interval '180 days';
  delete from public.claim_tokens where used_at is null and expires_at < now() - interval '30 days';
  delete from public.order_events where at < now() - interval '400 days';
$$;
-- Financial records (orders, invoices, payments, refunds, cash, stamp ledger, audit log) are never deleted by retention.

-- ============================================================================================
-- 5. Grants for new/replaced functions (deny by default, then allow-list)
-- ============================================================================================
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function public.api_public_menu(), public.api_table_by_code(text), public.api_token_board(), public.api_reward_rules() to anon, authenticated;
grant execute on function app.current_staff(), app.is_anonymous() to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'api\_%' loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'svc\_%' loop
      execute format('grant execute on function %s to service_role', f.sig);
    end loop;
  end if;
end $$;
