-- 009 Waiter-shown table QR: guest sees the bill on their phone, pays online, then joins the club.
-- Flow: waiter shows QR (pay key) -> guest opens bill (key checked, this phone may now pay) -> provider webhook settles
--       -> waiter's QR (or the guest's own phone) switches to a fresh single-use claim link -> membership card + stamp.
-- Keys are stored only as SHA-256 hashes, expire, and are replaced every time the waiter shows the QR again.
set check_function_bodies = off;

-- Waiters bring the bill to the table, so they may generate it (prices and tax are still computed by the server).
insert into public.role_permissions (role, permission) values ('waiter', 'invoice.finalize') on conflict do nothing;

create table public.bill_links (
  invoice_id uuid primary key references public.invoices(id),
  key_hash text not null unique,
  expires_at timestamptz not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.bill_links enable row level security; -- no policies: reachable only through the functions below
revoke all on public.bill_links from public, anon, authenticated;

create function app.table_bill_json(p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object('invoiceId', i.id, 'number', i.number, 'token', o.token, 'totalPaise', i.total_paise, 'paidPaise', app.paid_for(i.id),
    'settlement', i.settlement,
    'claimed', i.member_id is not null or exists (select 1 from public.claim_tokens ct where ct.invoice_id = i.id and ct.used_at is not null),
    'memberName', (select c.name from public.memberships m join public.customers c on c.id = m.customer_id where m.id = i.member_id),
    'claimExpiresAt', (select ct.expires_at from public.claim_tokens ct where ct.invoice_id = i.id and ct.used_at is null))
  from public.invoices i join public.orders o on o.id = i.order_id where i.id = p_id
$$;

create function app.rotate_claim(p_invoice uuid) returns text language plpgsql as $$
declare raw text := app.random_code(24);
begin
  insert into public.claim_tokens (invoice_id, token_hash, expires_at) values (p_invoice, app.sha256_hex(raw), now() + interval '72 hours')
    on conflict (invoice_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at;
  return raw;
end $$;

create function app.base_url(p_branch uuid) returns text language sql stable as $$
  select coalesce((select public_base_url from public.app_settings where branch_id = p_branch), '')
$$;

-- Waiter: the bills of one table session (no payment details, no customer contact data).
create function public.api_table_bills(p_session_id uuid) returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('order.serve');
begin
  return coalesce((select jsonb_agg(app.table_bill_json(i.id) order by i.created_at desc)
    from public.invoices i join public.orders o on o.id = i.order_id
    where o.session_id = p_session_id and i.branch_id = s.branch_id and i.status <> 'voided'), '[]');
end $$;

-- Waiter: what to show the guest right now. Unpaid -> pay link; paid and unclaimed -> club link; else done.
create function public.api_guest_qr(p_invoice_id uuid) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('order.serve'); inv public.invoices; raw text; kind text; url text;
begin
  perform app.rate_limit('guest_qr:' || s.id, 60, interval '1 minute');
  select * into inv from public.invoices where id = p_invoice_id and branch_id = s.branch_id for update;
  if not found or inv.status = 'voided' then perform app.err('NOT_FOUND', 'Bill not found'); end if;
  if inv.settlement <> 'settled' then
    raw := app.random_code(20);
    insert into public.bill_links (invoice_id, key_hash, expires_at, created_by) values (inv.id, app.sha256_hex(raw), now() + interval '6 hours', s.id)
      on conflict (invoice_id) do update set key_hash = excluded.key_hash, expires_at = excluded.expires_at, created_by = excluded.created_by, created_at = now();
    kind := 'pay'; url := app.base_url(inv.branch_id) || '#/bill/' || inv.id || '?k=' || raw;
  elsif inv.member_id is null and not exists (select 1 from public.claim_tokens where invoice_id = inv.id and used_at is not null) then
    raw := app.rotate_claim(inv.id);
    kind := 'club'; url := app.base_url(inv.branch_id) || '#/membership/claim?t=' || raw;
  else
    kind := 'done';
  end if;
  perform app.audit(s, 'guest.qr', coalesce(inv.number, inv.id::text) || ' ' || kind);
  return jsonb_build_object('kind', kind, 'url', url, 'invoice', app.table_bill_json(inv.id));
end $$;

-- Guest (anonymous session): open the bill from the waiter's QR. A valid key makes this phone the bill's payer,
-- so the existing api_get_invoice / api_create_gateway_intent checks apply unchanged.
create function public.api_open_table_bill(p_invoice_id uuid, p_key text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare bl public.bill_links; inv public.invoices;
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Session required'); end if;
  if (app.current_staff()).id is not null then perform app.err('FORBIDDEN', 'Staff accounts cannot open guest bills'); end if;
  perform app.rate_limit('open_bill:' || auth.uid(), 20, interval '10 minutes');
  select * into bl from public.bill_links where invoice_id = p_invoice_id;
  if not found or bl.expires_at < now() or bl.key_hash <> app.sha256_hex(coalesce(trim(p_key), '')) then
    perform app.err('NOT_FOUND', 'This bill link has expired. Ask your waiter to show the QR again.');
  end if;
  select * into inv from public.invoices where id = p_invoice_id;
  update public.orders set customer_auth_id = auth.uid() where id = inv.order_id;
  return app.invoice_json(inv.id);
end $$;

-- Guest who paid on this phone: a fresh single-use club link (null when already claimed).
create function public.api_bill_claim_link(p_invoice_id uuid) returns text language plpgsql security definer set search_path = public, app, pg_temp as $$
declare inv public.invoices; o public.orders;
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Session required'); end if;
  select * into inv from public.invoices where id = p_invoice_id;
  if not found then perform app.err('NOT_FOUND', 'Bill not found'); end if;
  select * into o from public.orders where id = inv.order_id;
  if o.customer_auth_id is distinct from auth.uid() then perform app.err('NOT_FOUND', 'Bill not found'); end if;
  if inv.settlement <> 'settled' then perform app.err('INVALID_STATE', 'Pay the bill first'); end if;
  if inv.member_id is not null or exists (select 1 from public.claim_tokens where invoice_id = inv.id and used_at is not null) then return null; end if;
  return app.base_url(inv.branch_id) || '#/membership/claim?t=' || app.rotate_claim(inv.id);
end $$;

-- Guest (anonymous session): see the paid bill behind a club code before joining. No personal data is returned.
create function public.api_claim_preview(p_token text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare ct public.claim_tokens; inv public.invoices; o public.orders; rule public.reward_rules; st text;
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Session required'); end if;
  perform app.rate_limit('claim_preview:' || auth.uid(), 30, interval '10 minutes');
  select * into ct from public.claim_tokens where token_hash = app.sha256_hex(coalesce(trim(p_token), ''));
  if not found then perform app.err('NOT_FOUND', 'This club code is not valid. Ask your waiter to show it again.'); end if;
  select * into inv from public.invoices where id = ct.invoice_id;
  select * into o from public.orders where id = inv.order_id;
  rule := app.rule_at(now());
  st := case when ct.used_at is not null or inv.member_id is not null then 'claimed' when inv.settlement <> 'settled' then 'unpaid' when ct.expires_at < now() then 'expired' else 'ready' end;
  return jsonb_build_object('status', st, 'number', inv.number, 'token', o.token,
    'tableLabel', (select t.label from public.restaurant_tables t where t.id = o.table_id), 'settledAt', inv.settled_at,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('name', ii.name, 'qty', ii.qty, 'amountPaise', ii.qty * ii.unit_price_paise) order by ii.seq) from public.invoice_items ii where ii.invoice_id = inv.id), '[]'),
    'subtotalPaise', inv.subtotal_paise, 'discountPaise', inv.discount_paise, 'taxPaise', inv.tax_paise, 'roundOffPaise', inv.round_off_paise, 'totalPaise', inv.total_paise,
    'eligibleForStamp', inv.total_paise - app.refunded_for(inv.id) >= rule.min_bill_paise,
    'offer', jsonb_build_object('visitsRequired', rule.visits_required, 'rewardItemName', rule.reward_item_name, 'memberDiscountBp', rule.member_discount_bp, 'minBillPaise', rule.min_bill_paise));
end $$;

-- Public: the current club offer, shown before a guest joins.
create function public.api_club_offer() returns jsonb language sql stable security definer set search_path = public, app, pg_temp as $$
  select jsonb_build_object('visitsRequired', r.visits_required, 'rewardItemName', r.reward_item_name, 'memberDiscountBp', r.member_discount_bp, 'minBillPaise', r.min_bill_paise)
  from app.rule_at(now()) r
$$;
revoke execute on function public.api_club_offer() from public;
grant execute on function public.api_club_offer() to anon, authenticated;

-- Grants: deny by default, then allow signed-in callers (each function checks role/ownership itself).
revoke execute on function app.table_bill_json(uuid), app.rotate_claim(uuid), app.base_url(uuid) from public, anon, authenticated;
revoke execute on function public.api_table_bills(uuid), public.api_guest_qr(uuid), public.api_open_table_bill(uuid, text), public.api_bill_claim_link(uuid), public.api_claim_preview(text) from public, anon;
grant execute on function public.api_table_bills(uuid), public.api_guest_qr(uuid), public.api_open_table_bill(uuid, text), public.api_bill_claim_link(uuid), public.api_claim_preview(text) to authenticated;
