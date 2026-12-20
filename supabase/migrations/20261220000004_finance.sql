-- 004 Invoices, invoice items, payment intents, allocations, refunds, cash sessions.
set check_function_bodies = off;
-- Money is integer paise everywhere. Final invoices are immutable; corrections are append-only.

create table public.invoice_counters (branch_id uuid not null references public.branches(id), fiscal_series text not null, last int not null, primary key (branch_id, fiscal_series));

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  order_id uuid not null references public.orders(id),
  fiscal_series text not null,
  number text not null,
  status text not null default 'finalized' check (status in ('draft','finalized','voided')),
  settlement text not null default 'unpaid' check (settlement in ('unpaid','partially_paid','settled')),
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  tax_paise bigint not null default 0 check (tax_paise >= 0),
  round_off_paise bigint not null default 0,
  total_paise bigint not null check (total_paise >= 0),
  member_id uuid,
  voucher_id uuid,
  created_at timestamptz not null default now(),
  finalized_at timestamptz not null default now(),
  settled_at timestamptz,
  created_by uuid references public.staff(id),
  unique (branch_id, fiscal_series, number),
  check (total_paise = subtotal_paise - discount_paise + tax_paise + round_off_paise)
);
create unique index invoices_one_live_per_order on public.invoices (order_id) where status <> 'voided';
create index invoices_branch_settlement on public.invoices (branch_id, settlement, created_at desc);
alter table public.orders add constraint orders_invoice_fk foreign key (invoice_id) references public.invoices(id);

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id),
  order_item_id uuid not null references public.order_items(id),
  name text not null,
  qty int not null check (qty > 0),
  unit_price_paise bigint not null check (unit_price_paise >= 0),
  discount_paise bigint not null check (discount_paise >= 0),
  taxable_paise bigint not null check (taxable_paise >= 0),
  tax_rate_bp int not null,
  tax_paise bigint not null check (tax_paise >= 0),
  total_paise bigint not null,
  seq int not null
);

-- Financial snapshot immutability: only settlement/status/settled_at/member_id may change on an invoice.
create function app.invoice_guard() returns trigger language plpgsql as $$
begin
  if (new.subtotal_paise, new.discount_paise, new.tax_paise, new.round_off_paise, new.total_paise, new.number, new.order_id, new.fiscal_series)
     is distinct from (old.subtotal_paise, old.discount_paise, old.tax_paise, old.round_off_paise, old.total_paise, old.number, old.order_id, old.fiscal_series) then
    raise exception 'FORBIDDEN: finalized invoice amounts are immutable';
  end if;
  if old.status = 'voided' and new.status <> 'voided' then raise exception 'FORBIDDEN: voided invoices cannot be revived'; end if;
  return new;
end $$;
create trigger invoices_immutable before update on public.invoices for each row execute function app.invoice_guard();
create function app.no_update() returns trigger language plpgsql as $$ begin raise exception 'FORBIDDEN: % rows are immutable', tg_table_name; end $$;
create trigger invoice_items_immutable before update or delete on public.invoice_items for each row execute function app.no_update();

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  invoice_id uuid not null references public.invoices(id),
  method text not null check (method in ('cash','card_terminal','upi_gateway')),
  provider text,
  external_ref text,
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  refunded_paise bigint not null default 0 check (refunded_paise >= 0),
  status text not null check (status in ('pending','verified','failed','partially_refunded','refunded')),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  created_by uuid references public.staff(id),
  check (refunded_paise <= amount_paise)
);
create unique index payments_external_ref on public.payments (method, external_ref) where external_ref is not null;
create index payments_invoice on public.payments (invoice_id);

create table public.payment_allocations (payment_id uuid not null references public.payments(id), invoice_id uuid not null references public.invoices(id), amount_paise bigint not null check (amount_paise > 0), primary key (payment_id, invoice_id));
create table public.refunds (id uuid primary key default gen_random_uuid(), payment_id uuid not null references public.payments(id), amount_paise bigint not null check (amount_paise > 0), reason text not null, approved_by uuid not null references public.staff(id), at timestamptz not null default now());
create table public.payment_events (id bigint generated always as identity primary key, provider text not null, event_id text not null, external_ref text, payload_hash text not null, outcome text not null, at timestamptz not null default now(), unique (provider, event_id));

create table public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  opened_by uuid not null references public.staff(id),
  opened_at timestamptz not null default now(),
  opening_paise bigint not null check (opening_paise >= 0),
  cash_sales_paise bigint not null default 0,
  refunds_paise bigint not null default 0,
  payouts_paise bigint not null default 0,
  closed_at timestamptz,
  closed_by uuid references public.staff(id),
  counted_paise bigint,
  variance_paise bigint
);
create unique index cash_sessions_one_open on public.cash_sessions (branch_id) where closed_at is null;
create table public.cash_movements (id bigint generated always as identity primary key, cash_session_id uuid not null references public.cash_sessions(id), kind text not null check (kind in ('sale','refund','payout')), amount_paise bigint not null check (amount_paise > 0), ref_id uuid, at timestamptz not null default now(), by_staff uuid references public.staff(id));

alter table public.invoice_counters enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.refunds enable row level security;
alter table public.payment_events enable row level security;
alter table public.cash_sessions enable row level security;
alter table public.cash_movements enable row level security;
create policy staff_read_invoices on public.invoices for select to authenticated using (branch_id = (app.current_staff()).branch_id);

-- ---------- billing ----------
create function app.paid_for(p_invoice uuid) returns bigint language sql stable as $$
  select coalesce(sum(amount_paise), 0) from public.payments where invoice_id = p_invoice and status in ('verified','partially_refunded','refunded')
$$;
create function app.refunded_for(p_invoice uuid) returns bigint language sql stable as $$
  select coalesce(sum(refunded_paise), 0) from public.payments where invoice_id = p_invoice
$$;
create function app.fiscal_series(p timestamptz default now()) returns text language sql immutable as $$
  select 'BS/' || y || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  from (select case when extract(month from app.ist_date(p)) >= 4 then extract(year from app.ist_date(p))::int else extract(year from app.ist_date(p))::int - 1 end as y) x
$$;
create function app.half_up_bp(p_amount bigint, p_bp int) returns bigint language sql immutable as $$
  select (p_amount * p_bp + 5000) / 10000
$$;

-- Mirrors src/domain/billing.ts calculateBill (voucher → member % → proportional allocation → per-line tax → optional rupee rounding).
create function app.calc_bill(p_order uuid, p_member_bp int, p_voucher_item uuid, p_round boolean) returns jsonb language plpgsql stable as $$
declare
  ids uuid[]; names text[]; qtys int[]; units bigint[]; taxes int[]; n int;
  gross bigint[]; vouch bigint[]; after bigint[]; alloc bigint[]; disc bigint; sum_after bigint := 0; rest bigint; subtotal bigint := 0;
  lines jsonb := '[]'; i int; taxable bigint; tax bigint; total_tax bigint := 0; raw bigint := 0; rounded bigint; vdisc bigint := 0; r record;
begin
  select array_agg(id order by seq), array_agg(name order by seq), array_agg(qty order by seq), array_agg(unit_price_paise order by seq), array_agg(tax_rate_bp order by seq)
    into ids, names, qtys, units, taxes from public.order_items where order_id = p_order and not cancelled;
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then perform app.err('INVALID_STATE', 'Order has no billable items'); end if;
  gross := array_fill(0::bigint, array[n]); vouch := array_fill(0::bigint, array[n]); after := array_fill(0::bigint, array[n]); alloc := array_fill(0::bigint, array[n]);
  for i in 1 .. n loop gross[i] := qtys[i]::bigint * units[i]; subtotal := subtotal + gross[i]; end loop;
  if p_voucher_item is not null then
    i := array_position(ids, p_voucher_item);
    if i is null then perform app.err('VALIDATION', 'Voucher item is not on this bill'); end if;
    vouch[i] := units[i]; vdisc := units[i];
  end if;
  for i in 1 .. n loop after[i] := gross[i] - vouch[i]; sum_after := sum_after + after[i]; end loop;
  disc := app.half_up_bp(sum_after, coalesce(p_member_bp, 0));
  if sum_after > 0 and disc > 0 then
    for i in 1 .. n loop alloc[i] := (disc * after[i]) / sum_after; end loop;
    rest := disc - (select sum(x) from unnest(alloc) x);
    for r in select ord from unnest(after) with ordinality as u(w, ord) order by ((disc * w) % sum_after) desc, ord asc loop
      exit when rest <= 0;
      alloc[r.ord] := alloc[r.ord] + 1; rest := rest - 1;
    end loop;
  end if;
  for i in 1 .. n loop
    taxable := gross[i] - vouch[i] - alloc[i];
    tax := app.half_up_bp(taxable, taxes[i]);
    total_tax := total_tax + tax; raw := raw + taxable + tax;
    lines := lines || jsonb_build_object('orderItemId', ids[i], 'name', names[i], 'qty', qtys[i], 'unitPricePaise', units[i], 'discountPaise', vouch[i] + alloc[i],
      'taxablePaise', taxable, 'taxRateBp', taxes[i], 'taxPaise', tax, 'totalPaise', taxable + tax, 'seq', i);
  end loop;
  rounded := case when p_round then ((raw + 50) / 100) * 100 else raw end;
  return jsonb_build_object('lines', lines, 'subtotalPaise', subtotal, 'voucherDiscountPaise', vdisc, 'memberDiscountPaise', disc, 'discountPaise', vdisc + disc,
    'taxPaise', total_tax, 'roundOffPaise', rounded - raw, 'totalPaise', rounded);
end $$;

create function app.invoice_json(p_id uuid, p_claim_raw text default null) returns jsonb language sql stable as $$
  select jsonb_build_object('id', i.id, 'orderId', i.order_id, 'number', i.number, 'status', i.status, 'settlement', i.settlement,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('orderItemId', ii.order_item_id, 'name', ii.name, 'qty', ii.qty, 'unitPricePaise', ii.unit_price_paise,
      'discountPaise', ii.discount_paise, 'taxPaise', ii.tax_paise, 'totalPaise', ii.total_paise) order by ii.seq) from public.invoice_items ii where ii.invoice_id = i.id), '[]'),
    'subtotalPaise', i.subtotal_paise, 'discountPaise', i.discount_paise, 'taxPaise', i.tax_paise, 'roundOffPaise', i.round_off_paise, 'totalPaise', i.total_paise,
    'paidPaise', app.paid_for(i.id), 'refundedPaise', app.refunded_for(i.id), 'memberId', i.member_id,
    'memberName', (select c.name from public.memberships m join public.customers c on c.id = m.customer_id where m.id = i.member_id),
    'voucherId', i.voucher_id, 'token', o.token, 'tableLabel', t.label, 'createdAt', i.created_at, 'finalizedAt', i.finalized_at, 'settledAt', i.settled_at,
    'claimUrl', case when p_claim_raw is null then null else coalesce((select public_base_url from public.app_settings where branch_id = i.branch_id), '') || '#/membership/claim?t=' || p_claim_raw end,
    'claimed', i.member_id is not null or exists (select 1 from public.claim_tokens ct where ct.invoice_id = i.id and ct.used_at is not null))
  from public.invoices i join public.orders o on o.id = i.order_id left join public.restaurant_tables t on t.id = o.table_id
  where i.id = p_id
$$;

create function app.finalize_core(p_order uuid, p_member_code text, p_voucher uuid, p_staff public.staff) returns uuid language plpgsql as $$
declare o public.orders; mem public.memberships; v public.vouchers; rule public.reward_rules; bill jsonb; series text; num int; inv_id uuid; vitem uuid; line jsonb; rounding boolean;
begin
  select * into o from public.orders where id = p_order for update;
  if not found then perform app.err('NOT_FOUND', 'Order not found'); end if;
  if o.invoice_id is not null and exists (select 1 from public.invoices where id = o.invoice_id and status <> 'voided') then return o.invoice_id; end if;
  if o.status = 'cancelled' then perform app.err('INVALID_STATE', 'Order is cancelled'); end if;
  if nullif(trim(p_member_code), '') is not null then
    select * into mem from public.memberships where member_code = upper(trim(p_member_code));
    if not found then perform app.err('NOT_FOUND', 'Member not found'); end if;
  end if;
  rule := app.rule_at(now());
  if p_voucher is not null then
    select * into v from public.vouchers where id = p_voucher for update;
    if not found or mem.id is null or v.member_id <> mem.id then perform app.err('VALIDATION', 'Voucher does not belong to this member'); end if;
    if v.status <> 'issued' then perform app.err('ALREADY_CLAIMED', format('Voucher is %s', v.status)); end if;
    if v.expires_at < now() then update public.vouchers set status = 'expired' where id = v.id; perform app.err('TOKEN_EXPIRED', 'Voucher expired'); end if;
    select id into vitem from public.order_items where order_id = o.id and not cancelled and name = v.item_name order by seq limit 1;
    if vitem is null then perform app.err('VALIDATION', format('Add %s to the order to redeem the voucher', v.item_name)); end if;
    update public.vouchers set status = 'reserved' where id = v.id;
  end if;
  select coalesce(round_to_rupee, true) into rounding from public.app_settings where branch_id = o.branch_id;
  bill := app.calc_bill(o.id, case when mem.id is null then 0 else rule.member_discount_bp end, vitem, coalesce(rounding, true));
  series := app.fiscal_series(now());
  insert into public.invoice_counters (branch_id, fiscal_series, last) values (o.branch_id, series, 1)
    on conflict (branch_id, fiscal_series) do update set last = public.invoice_counters.last + 1 returning last into num;
  insert into public.invoices (branch_id, order_id, fiscal_series, number, subtotal_paise, discount_paise, tax_paise, round_off_paise, total_paise, member_id, voucher_id, created_by)
  values (o.branch_id, o.id, series, series || '/' || lpad(num::text, 6, '0'), (bill ->> 'subtotalPaise')::bigint, (bill ->> 'discountPaise')::bigint, (bill ->> 'taxPaise')::bigint,
    (bill ->> 'roundOffPaise')::bigint, (bill ->> 'totalPaise')::bigint, mem.id, p_voucher, p_staff.id) returning id into inv_id;
  for line in select * from jsonb_array_elements(bill -> 'lines') loop
    insert into public.invoice_items (invoice_id, order_item_id, name, qty, unit_price_paise, discount_paise, taxable_paise, tax_rate_bp, tax_paise, total_paise, seq)
    values (inv_id, (line ->> 'orderItemId')::uuid, line ->> 'name', (line ->> 'qty')::int, (line ->> 'unitPricePaise')::bigint, (line ->> 'discountPaise')::bigint,
      (line ->> 'taxablePaise')::bigint, (line ->> 'taxRateBp')::int, (line ->> 'taxPaise')::bigint, (line ->> 'totalPaise')::bigint, (line ->> 'seq')::int);
  end loop;
  update public.orders set invoice_id = inv_id, version = version + 1 where id = o.id;
  if p_staff.id is not null then perform app.audit(p_staff, 'invoice.finalize', format('%s %s paise', series || '/' || lpad(num::text, 6, '0'), bill ->> 'totalPaise'));
  else perform app.audit_label('customer', 'invoice.finalize', series || '/' || lpad(num::text, 6, '0')); end if;
  return inv_id;
end $$;

create function app.maybe_close(p_order uuid) returns void language plpgsql as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order;
  if o.status in ('served','collected') and exists (select 1 from public.invoices where id = o.invoice_id and settlement = 'settled') then
    perform app.set_order(o.id, 'closed', 'system');
  end if;
end $$;

-- Settlement side-effects in the SAME transaction: voucher redemption, prepaid acceptance, stamp/claim token, receipt print job, outbox.
create function app.on_settled(p_invoice uuid, p_actor text) returns text language plpgsql as $$
declare inv public.invoices; o public.orders; raw text; hours int;
begin
  update public.invoices set settlement = 'settled', settled_at = now() where id = p_invoice returning * into inv;
  select * into o from public.orders where id = inv.order_id;
  if inv.voucher_id is not null then
    update public.vouchers set status = 'redeemed', redeemed_invoice_id = inv.id where id = inv.voucher_id and status = 'reserved';
    insert into public.redemptions (voucher_id, invoice_id) values (inv.voucher_id, inv.id) on conflict do nothing;
  end if;
  if o.prepaid and o.status = 'submitted' then perform app.accept_internal(o.id, 'system (prepaid verified)'); end if;
  perform app.maybe_close(o.id);
  if inv.member_id is not null then
    perform app.award_stamp(inv.id, inv.member_id);
  else
    raw := app.random_code(24);
    select coalesce(claim_token_hours, 72) into hours from public.app_settings where branch_id = inv.branch_id;
    insert into public.claim_tokens (invoice_id, token_hash, expires_at) values (inv.id, app.sha256_hex(raw), now() + make_interval(hours => coalesce(hours, 72)))
      on conflict (invoice_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at where public.claim_tokens.used_at is null;
  end if;
  insert into public.print_jobs (branch_id, kind, ref_id, copies) values (inv.branch_id, 'receipt', inv.id, 0);
  perform app.audit_label(p_actor, 'invoice.settled', inv.number);
  return raw;
end $$;

create function public.api_finalize_invoice(p_order_id uuid, p_member_code text, p_voucher_id uuid, p_request_id text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('invoice.finalize'); o public.orders; prior jsonb; inv uuid; body jsonb := jsonb_build_object('o', p_order_id, 'm', p_member_code, 'v', p_voucher_id);
begin
  prior := app.idem_get(s.id::text, 'finalize', p_request_id, body);
  if prior is not null then return app.invoice_json((prior ->> 'id')::uuid); end if;
  select * into o from public.orders where id = p_order_id and branch_id = s.branch_id;
  if not found then perform app.err('NOT_FOUND', 'Order not found'); end if;
  if o.status = 'submitted' then perform app.err('INVALID_STATE', 'Accept the order first'); end if;
  inv := app.finalize_core(o.id, p_member_code, p_voucher_id, s);
  perform app.idem_put(s.id::text, 'finalize', p_request_id, body, jsonb_build_object('id', inv));
  return app.invoice_json(inv);
end $$;

create function public.api_list_invoices(p_settlement text[] default null, p_date date default null) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.current_staff();
begin
  if s.id is null or not (app.has_perm(s.role, 'invoice.view') or app.has_perm(s.role, 'invoice.finalize')) then perform app.err('FORBIDDEN', 'Not allowed'); end if;
  return coalesce((select jsonb_agg(app.invoice_json(i.id) order by i.created_at desc) from (
    select id, created_at from public.invoices where branch_id = s.branch_id and status <> 'voided'
      and (p_settlement is null or settlement = any(p_settlement)) and (p_date is null or app.ist_date(created_at) = p_date)
      and (p_date is not null or created_at > now() - interval '3 days' or settlement <> 'settled')
    order by created_at desc limit 300) i), '[]');
end $$;

-- Staff of the branch, or the customer who placed the (prepaid) order.
create function public.api_get_invoice(p_invoice_id uuid) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare ok boolean;
begin
  select exists (select 1 from public.invoices i join public.orders o on o.id = i.order_id
    where i.id = p_invoice_id and (o.customer_auth_id = auth.uid() or i.branch_id = (app.current_staff()).branch_id)) into ok;
  if not ok then perform app.err('NOT_FOUND', 'Invoice not found'); end if;
  return app.invoice_json(p_invoice_id);
end $$;

create function app.payment_json(p public.payments) returns jsonb language sql stable as $$
  select jsonb_build_object('id', p.id, 'invoiceId', p.invoice_id, 'method', p.method, 'amountPaise', p.amount_paise, 'refundedPaise', p.refunded_paise, 'status', p.status,
    'externalRef', p.external_ref, 'createdAt', p.created_at, 'createdBy', (select name from public.staff where id = p.created_by))
$$;

create function public.api_list_payments(p_invoice_id uuid) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('invoice.view');
begin
  return coalesce((select jsonb_agg(app.payment_json(p) order by p.created_at) from public.payments p where p.invoice_id = p_invoice_id and p.branch_id = s.branch_id), '[]');
end $$;

create function public.api_record_payment(p_invoice_id uuid, p_method text, p_amount_paise bigint, p_reference text, p_request_id text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('payment.record'); inv public.invoices; prior jsonb; paid bigint; cs public.cash_sessions; pid uuid; raw text;
  body jsonb := jsonb_build_object('i', p_invoice_id, 'm', p_method, 'a', p_amount_paise, 'r', p_reference);
begin
  if p_method = 'upi_gateway' then perform app.err('VALIDATION', 'Gateway payments are verified by the provider webhook, not entered manually'); end if;
  if p_method not in ('cash','card_terminal') then perform app.err('VALIDATION', 'Unknown payment method'); end if;
  prior := app.idem_get(s.id::text, 'record_payment', p_request_id, body);
  if prior is not null then return app.invoice_json(p_invoice_id); end if;
  select * into inv from public.invoices where id = p_invoice_id and branch_id = s.branch_id for update;
  if not found or inv.status <> 'finalized' then perform app.err('INVALID_STATE', 'Invoice is not payable'); end if;
  if p_amount_paise is null or p_amount_paise <= 0 then perform app.err('VALIDATION', 'Enter a positive amount'); end if;
  paid := app.paid_for(inv.id);
  if paid + p_amount_paise > inv.total_paise then perform app.err('VALIDATION', format('Exceeds balance of %s paise', inv.total_paise - paid)); end if;
  if p_method = 'cash' then
    select * into cs from public.cash_sessions where branch_id = s.branch_id and closed_at is null for update;
    if not found then perform app.err('INVALID_STATE', 'Open a cash session first'); end if;
  end if;
  if p_method = 'card_terminal' and coalesce(trim(p_reference), '') = '' then perform app.err('VALIDATION', 'Enter the card terminal approval code'); end if;
  begin
    insert into public.payments (branch_id, invoice_id, method, external_ref, amount_paise, status, verified_at, created_by)
    values (s.branch_id, inv.id, p_method, nullif(trim(p_reference), ''), p_amount_paise, 'verified', now(), s.id) returning id into pid;
  exception when unique_violation then perform app.err('CONFLICT', 'This reference was already used');
  end;
  insert into public.payment_allocations (payment_id, invoice_id, amount_paise) values (pid, inv.id, p_amount_paise);
  if p_method = 'cash' then
    update public.cash_sessions set cash_sales_paise = cash_sales_paise + p_amount_paise where id = cs.id;
    insert into public.cash_movements (cash_session_id, kind, amount_paise, ref_id, by_staff) values (cs.id, 'sale', p_amount_paise, pid, s.id);
  end if;
  perform app.audit(s, 'payment.record', format('%s %s %s paise', inv.number, p_method, p_amount_paise));
  if paid + p_amount_paise = inv.total_paise then raw := app.on_settled(inv.id, s.name);
  else update public.invoices set settlement = 'partially_paid' where id = inv.id; end if;
  perform app.idem_put(s.id::text, 'record_payment', p_request_id, body, jsonb_build_object('payment', pid));
  return app.invoice_json(inv.id, raw);
end $$;

-- Creates a pending gateway payment for the outstanding balance. Callable by the ordering customer or cashier.
-- The Edge Function `payment-create` calls this, then the provider; verification happens only via signed webhook.
create function public.api_create_gateway_intent(p_invoice_id uuid, p_request_id text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare inv public.invoices; o public.orders; s public.staff := app.current_staff(); bal bigint; pid uuid; prior jsonb; actor text := coalesce(auth.uid()::text, 'anon');
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Session required'); end if;
  prior := app.idem_get(actor, 'gateway_intent', p_request_id, jsonb_build_object('i', p_invoice_id));
  if prior is not null then return prior; end if;
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found or inv.status <> 'finalized' then perform app.err('INVALID_STATE', 'Invoice is not payable'); end if;
  select * into o from public.orders where id = inv.order_id;
  if not (o.customer_auth_id = auth.uid() or (s.id is not null and s.branch_id = inv.branch_id and app.has_perm(s.role, 'payment.record'))) then perform app.err('FORBIDDEN', 'Not allowed'); end if;
  bal := inv.total_paise - app.paid_for(inv.id);
  if bal <= 0 then perform app.err('INVALID_STATE', 'Already paid'); end if;
  insert into public.payments (branch_id, invoice_id, method, provider, amount_paise, status, created_by) values (inv.branch_id, inv.id, 'upi_gateway', 'pending_config', bal, 'pending', s.id) returning id into pid;
  return app.idem_put(actor, 'gateway_intent', p_request_id, jsonb_build_object('i', p_invoice_id), jsonb_build_object('paymentId', pid, 'amountPaise', bal, 'currency', 'INR', 'invoiceNumber', inv.number));
end $$;

-- Service role only: attach the provider's order/intent id after the Edge Function creates it.
create function public.svc_attach_provider_ref(p_payment_id uuid, p_provider text, p_external_ref text) returns void language sql security definer set search_path = public, app, pg_temp as $$
  update public.payments set provider = p_provider, external_ref = p_external_ref where id = p_payment_id and status = 'pending'
$$;

-- Service role only: apply a VERIFIED (signature-checked) provider event. Idempotent; never regresses a verified payment.
create function public.svc_gateway_event(p_provider text, p_event_id text, p_external_ref text, p_amount_paise bigint, p_currency text, p_success boolean, p_payload_hash text)
returns text language plpgsql security definer set search_path = public, app, pg_temp as $$
declare p public.payments; inv public.invoices; outcome text;
begin
  if exists (select 1 from public.payment_events where provider = p_provider and event_id = p_event_id) then return 'duplicate'; end if;
  select * into p from public.payments where method = 'upi_gateway' and external_ref = p_external_ref for update;
  if not found then outcome := 'unknown_payment';
  elsif p.status <> 'pending' then outcome := 'ignored_' || p.status;
  elsif not p_success then update public.payments set status = 'failed' where id = p.id; outcome := 'failed';
  elsif p_currency <> 'INR' or p_amount_paise <> p.amount_paise then outcome := 'amount_mismatch';
    perform app.audit_label('gateway', 'payment.mismatch', format('%s expected %s got %s %s', p.external_ref, p.amount_paise, p_amount_paise, p_currency));
  else
    select * into inv from public.invoices where id = p.invoice_id for update;
    if inv.status <> 'finalized' or app.paid_for(inv.id) + p.amount_paise > inv.total_paise then
      outcome := 'over_allocation';
      perform app.audit_label('gateway', 'payment.over_allocation', p.external_ref);
    else
      update public.payments set status = 'verified', verified_at = now() where id = p.id;
      insert into public.payment_allocations (payment_id, invoice_id, amount_paise) values (p.id, inv.id, p.amount_paise);
      perform app.audit_label('gateway', 'payment.verified', format('%s %s paise', inv.number, p.amount_paise));
      if app.paid_for(inv.id) = inv.total_paise then perform app.on_settled(inv.id, 'gateway');
      else update public.invoices set settlement = 'partially_paid' where id = inv.id; end if;
      outcome := 'verified';
    end if;
  end if;
  insert into public.payment_events (provider, event_id, external_ref, payload_hash, outcome) values (p_provider, p_event_id, p_external_ref, p_payload_hash, outcome);
  return outcome;
end $$;

-- ---------- cash drawer ----------
create function app.cash_json(c public.cash_sessions) returns jsonb language sql stable as $$
  select case when c.id is null then null else jsonb_build_object('id', c.id, 'openedBy', (select name from public.staff where id = c.opened_by), 'openedAt', c.opened_at,
    'openingPaise', c.opening_paise, 'cashSalesPaise', c.cash_sales_paise, 'refundsPaise', c.refunds_paise, 'payoutsPaise', c.payouts_paise, 'closedAt', c.closed_at,
    'countedPaise', c.counted_paise, 'variancePaise', c.variance_paise) end
$$;
create function public.api_current_cash_session() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('cash.manage'); c public.cash_sessions;
begin
  select * into c from public.cash_sessions where branch_id = s.branch_id and closed_at is null;
  return app.cash_json(c);
end $$;
create function public.api_open_cash_session(p_opening_paise bigint) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('cash.manage'); c public.cash_sessions;
begin
  if p_opening_paise is null or p_opening_paise < 0 then perform app.err('VALIDATION', 'Invalid opening cash'); end if;
  begin
    insert into public.cash_sessions (branch_id, opened_by, opening_paise) values (s.branch_id, s.id, p_opening_paise) returning * into c;
  exception when unique_violation then perform app.err('CONFLICT', 'A cash session is already open');
  end;
  perform app.audit(s, 'cash.open', format('%s paise', p_opening_paise));
  return app.cash_json(c);
end $$;
create function public.api_close_cash_session(p_counted_paise bigint) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('cash.manage'); c public.cash_sessions; expected bigint;
begin
  if p_counted_paise is null or p_counted_paise < 0 then perform app.err('VALIDATION', 'Invalid counted cash'); end if;
  select * into c from public.cash_sessions where branch_id = s.branch_id and closed_at is null for update;
  if not found then perform app.err('INVALID_STATE', 'No open cash session'); end if;
  expected := c.opening_paise + c.cash_sales_paise - c.refunds_paise - c.payouts_paise;
  update public.cash_sessions set closed_at = now(), closed_by = s.id, counted_paise = p_counted_paise, variance_paise = p_counted_paise - expected where id = c.id returning * into c;
  perform app.audit(s, 'cash.close', format('expected %s counted %s variance %s paise', expected, p_counted_paise, c.variance_paise));
  return app.cash_json(c);
end $$;

-- ---------- refunds ----------
create function public.api_approve_refund(p_payment_id uuid, p_amount_paise bigint, p_reason text, p_request_id text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('refund.approve'); p public.payments; inv public.invoices; prior jsonb; net bigint; st record; minb bigint;
  body jsonb := jsonb_build_object('p', p_payment_id, 'a', p_amount_paise, 'r', p_reason);
begin
  prior := app.idem_get(s.id::text, 'refund', p_request_id, body);
  if prior is not null then select * into p from public.payments where id = p_payment_id; return app.payment_json(p); end if;
  select * into p from public.payments where id = p_payment_id and branch_id = s.branch_id for update;
  if not found or p.status not in ('verified','partially_refunded') then perform app.err('INVALID_STATE', 'Payment cannot be refunded'); end if;
  if coalesce(trim(p_reason), '') = '' then perform app.err('VALIDATION', 'Reason required'); end if;
  if p_amount_paise is null or p_amount_paise <= 0 or p.refunded_paise + p_amount_paise > p.amount_paise then perform app.err('VALIDATION', 'Refund exceeds refundable amount'); end if;
  update public.payments set refunded_paise = refunded_paise + p_amount_paise,
    status = case when refunded_paise + p_amount_paise = amount_paise then 'refunded' else 'partially_refunded' end where id = p.id returning * into p;
  insert into public.refunds (payment_id, amount_paise, reason, approved_by) values (p.id, p_amount_paise, trim(p_reason), s.id);
  if p.method = 'cash' then
    update public.cash_sessions set refunds_paise = refunds_paise + p_amount_paise where branch_id = s.branch_id and closed_at is null;
    insert into public.cash_movements (cash_session_id, kind, amount_paise, ref_id, by_staff)
      select id, 'refund', p_amount_paise, p.id, s.id from public.cash_sessions where branch_id = s.branch_id and closed_at is null;
  end if;
  select * into inv from public.invoices where id = p.invoice_id;
  net := inv.total_paise - app.refunded_for(inv.id);
  -- Loyalty compensation: reverse the stamp if the net bill falls below the rule minimum in force when stamped.
  select l.* into st from public.stamp_ledger l where l.invoice_id = inv.id and l.kind = 'award'
    and not exists (select 1 from public.stamp_ledger r where r.invoice_id = inv.id and r.kind = 'reverse');
  if st.id is not null then
    select min_bill_paise into minb from public.reward_rules where version = st.rule_version;
    if net < coalesce(minb, 0) then
      insert into public.stamp_ledger (invoice_id, member_id, kind, delta, rule_version, paid_date) values (inv.id, st.member_id, 'reverse', -1, st.rule_version, st.paid_date);
      perform app.inbox(st.member_id, 'stamp', 'Stamp reversed', format('A refund on bill %s removed its visit stamp.', inv.number));
      perform app.audit(s, 'loyalty.stamp_reversed', inv.number);
    end if;
  end if;
  perform app.audit(s, 'refund.approve', format('%s %s paise — %s', inv.number, p_amount_paise, p_reason));
  perform app.idem_put(s.id::text, 'refund', p_request_id, body, jsonb_build_object('payment', p.id));
  return app.payment_json(p);
end $$;
