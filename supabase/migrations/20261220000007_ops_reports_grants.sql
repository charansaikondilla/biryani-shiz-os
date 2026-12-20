-- 007 Inventory, attendance, staff admin, reports, retention jobs, realtime, and the final grant lockdown.
set check_function_bodies = off;

create table public.ingredients (id uuid primary key default gen_random_uuid(), branch_id uuid not null references public.branches(id), name text not null, unit text not null check (unit in ('g','kg','ml','l','pc')), low_stock_threshold numeric not null default 0, unique (branch_id, name));
create table public.recipes (item_id uuid not null references public.menu_items(id), ingredient_id uuid not null references public.ingredients(id), qty numeric not null check (qty > 0), primary key (item_id, ingredient_id));
create table public.stock_movements (
  id bigint generated always as identity primary key,
  branch_id uuid not null references public.branches(id),
  ingredient_id uuid not null references public.ingredients(id),
  kind text not null check (kind in ('purchase','consumption_estimate','consumption_actual','wastage','adjustment')),
  qty numeric not null, cost_paise bigint, note text, at timestamptz not null default now(), by_staff uuid references public.staff(id)
);
create table public.expenses (id uuid primary key default gen_random_uuid(), branch_id uuid not null references public.branches(id), category text not null, amount_paise bigint not null check (amount_paise > 0), is_estimate boolean not null default false, spent_on date not null, note text, created_by uuid references public.staff(id));
create table public.attendance (id uuid primary key default gen_random_uuid(), staff_id uuid not null references public.staff(id), clock_in timestamptz not null default now(), clock_out timestamptz, shift_id uuid references public.shifts(id));
create table public.approval_requests (id uuid primary key default gen_random_uuid(), branch_id uuid not null references public.branches(id), kind text not null, ref_id uuid, requested_by uuid references public.staff(id), approved_by uuid references public.staff(id), status text not null default 'pending' check (status in ('pending','approved','rejected')), note text, created_at timestamptz not null default now());

alter table public.ingredients enable row level security;
alter table public.recipes enable row level security;
alter table public.stock_movements enable row level security;
alter table public.expenses enable row level security;
alter table public.attendance enable row level security;
alter table public.approval_requests enable row level security;

-- ---------- staff admin ----------
create function app.staff_json(s public.staff) returns jsonb language sql stable as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'role', s.role, 'branchId', s.branch_id, 'active', s.active, 'email', s.email)
$$;
create function public.api_list_staff() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.current_staff();
begin
  if s.id is null or s.role not in ('owner','manager') then perform app.err('FORBIDDEN', 'Not allowed'); end if;
  return coalesce((select jsonb_agg(app.staff_json(x) order by x.created_at) from public.staff x where x.branch_id = s.branch_id), '[]');
end $$;
-- Called by the `admin-create-staff` Edge Function (service role) after it creates/invites the auth user.
create function public.svc_create_staff(p_actor_auth uuid, p_auth_user uuid, p_name text, p_email text, p_role text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare actor public.staff; s public.staff;
begin
  select * into actor from public.staff where auth_user_id = p_actor_auth and active and role = 'owner';
  if actor.id is null then perform app.err('FORBIDDEN', 'Only the owner can add staff'); end if;
  insert into public.staff (auth_user_id, branch_id, name, email, role) values (p_auth_user, actor.branch_id, trim(p_name), lower(trim(p_email)), p_role) returning * into s;
  perform app.audit(actor, 'staff.create', format('%s as %s', s.name, s.role));
  return app.staff_json(s);
end $$;
create function public.api_set_staff_active(p_staff_id uuid, p_active boolean) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('staff.manage'); n text;
begin
  if p_staff_id = s.id then perform app.err('INVALID_STATE', 'You cannot suspend yourself'); end if;
  update public.staff set active = p_active where id = p_staff_id and branch_id = s.branch_id returning name into n;
  if n is null then perform app.err('NOT_FOUND', 'Staff not found'); end if;
  perform app.audit(s, case when p_active then 'staff.reactivate' else 'staff.suspend' end, n);
end $$;
create function public.api_set_staff_role(p_staff_id uuid, p_role text) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('staff.manage'); n text;
begin
  if p_staff_id = s.id then perform app.err('INVALID_STATE', 'You cannot change your own role'); end if;
  if not exists (select 1 from public.roles where code = p_role) then perform app.err('VALIDATION', 'Unknown role'); end if;
  update public.staff set role = p_role where id = p_staff_id and branch_id = s.branch_id returning name into n;
  if n is null then perform app.err('NOT_FOUND', 'Staff not found'); end if;
  perform app.audit(s, 'staff.role', format('%s → %s', n, p_role));
end $$;

create function public.api_list_audit() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('audit.view');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id::text, 'at', a.at, 'actor', a.actor_label, 'action', a.action, 'detail', a.detail) order by a.at desc, a.id desc)
    from (select * from public.audit_logs where branch_id = s.branch_id order by at desc, id desc limit 200) a), '[]');
end $$;

-- ---------- reports (cost and margin are owner-only) ----------
create function public.api_report(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('reports.view'); owner boolean := s.role = 'owner'; r jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then perform app.err('VALIDATION', 'Invalid date range'); end if;
  with inv as (
    select * from public.invoices where branch_id = s.branch_id and status = 'finalized' and settlement = 'settled' and app.ist_date(settled_at) between p_from and p_to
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
    'members', (select count(*) from public.memberships),
    'repeatMembers', (select count(*) from (select member_id from public.stamp_ledger group by member_id having sum(delta) >= 2) x),
    'vouchersOutstanding', (select count(*) from public.vouchers where status = 'issued' and expires_at > now()),
    'vouchersRedeemed', (select count(*) from public.vouchers where status = 'redeemed'),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'salesPaise', amt, 'orders', n) order by d) from (select app.ist_date(settled_at) d, sum(total_paise) amt, count(*) n from inv group by 1) x), '[]')
  ) into r;
  return r;
end $$;

-- ---------- scheduled jobs (pg_cron) ----------
create function app.retention() returns void language sql as $$
  delete from public.idempotency_keys where created_at < now() - interval '30 days';
  delete from app.rate_limits where window_start < now() - interval '1 day';
  update public.vouchers set status = 'expired' where status = 'issued' and expires_at < now();
  update public.vouchers set status = 'issued' where status = 'reserved' and not exists (select 1 from public.invoices i where i.voucher_id = vouchers.id and i.status = 'finalized');
$$;
create function app.monthly_job() returns void language plpgsql as $$
begin
  perform app.issue_monthly_rewards(to_char((app.ist_date() - interval '1 month'), 'YYYY-MM'), 'scheduler');
exception when others then
  perform app.audit_label('scheduler', 'rewards.issue_monthly_failed', sqlerrm);
end $$;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('bsos-retention', '17 21 * * *', 'select app.retention()');          -- 02:47 IST daily
    perform cron.schedule('bsos-monthly-rewards', '41 18 * * *', 'select app.monthly_job()'); -- 00:11 IST daily; issues for the previous month once (idempotent)
  end if;
end $$;

-- ---------- realtime (hint channel; RLS restricts rows to the staff member's branch) ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.orders, public.kot_tickets, public.invoices, public.table_sessions;
  end if;
end $$;

-- ---------- grants: deny by default, then allow-list ----------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema app from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- realtime row reads (filtered by RLS policies above)
grant select on public.orders, public.kot_tickets, public.invoices, public.table_sessions to authenticated;
grant usage on schema app to authenticated; -- RLS policies call app.current_staff()
grant execute on function app.current_staff(), app.is_anonymous() to authenticated;

-- public (anonymous browser) endpoints
grant execute on function public.api_public_menu(), public.api_table_by_code(text), public.api_token_board(), public.api_reward_rules() to anon, authenticated;

-- signed-in (staff or anonymous customer device) endpoints; each function authorises internally
grant execute on function
  public.api_me(),
  public.api_submit_public_order(text, text, jsonb, int, text, text), public.api_public_order(uuid), public.api_get_invoice(uuid), public.api_create_gateway_intent(uuid, text),
  public.api_claim_paid_bill(text, text, text, boolean, text), public.api_customer_home(), public.api_recover_member(text), public.api_mark_inbox_read(uuid),
  public.api_set_marketing_consent(boolean), public.api_register_device_token(text, text),
  public.api_admin_menu(), public.api_upsert_menu_item(jsonb), public.api_set_availability(uuid, boolean), public.api_upsert_category(text, uuid), public.api_price_history(),
  public.api_list_tables(), public.api_create_table(text, text, int), public.api_update_table(uuid, jsonb),
  public.api_floor(), public.api_open_table(uuid, text), public.api_close_table_session(uuid), public.api_mark_table_clean(uuid),
  public.api_submit_staff_order(uuid, text, jsonb, int, text, text), public.api_list_orders(text[], text[], date), public.api_accept_order(uuid, int),
  public.api_set_order_status(uuid, text, int, text), public.api_cancel_order_item(uuid, uuid, text),
  public.api_list_kots(boolean), public.api_transition_kot(uuid, text, int),
  public.api_finalize_invoice(uuid, text, uuid, text), public.api_list_invoices(text[], date), public.api_list_payments(uuid), public.api_record_payment(uuid, text, bigint, text, text),
  public.api_current_cash_session(), public.api_open_cash_session(bigint), public.api_close_cash_session(bigint), public.api_approve_refund(uuid, bigint, text, text),
  public.api_lookup_member(text), public.api_list_members(), public.api_set_reward_rule(jsonb), public.api_issue_monthly_rewards(text),
  public.api_schedule_campaign(text, text), public.api_print_job(text, uuid), public.api_list_print_jobs(), public.api_resolve_print_job(uuid, boolean),
  public.api_list_staff(), public.api_set_staff_active(uuid, boolean), public.api_set_staff_role(uuid, text), public.api_list_audit(), public.api_report(date, date)
to authenticated;

-- service-role only (Edge Functions with the secret key)
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema app to service_role;
    grant execute on function public.svc_attach_provider_ref(uuid, text, text), public.svc_gateway_event(text, text, text, bigint, text, boolean, text),
      public.svc_lease_notification_jobs(int), public.svc_complete_notification_job(uuid, int, text, text[]), public.svc_create_staff(uuid, uuid, text, text, text) to service_role;
  end if;
end $$;
