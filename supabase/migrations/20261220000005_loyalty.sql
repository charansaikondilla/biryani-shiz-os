-- 005 Customers, membership, claim tokens, stamp ledger, rule versions, vouchers, inbox.
set check_function_bodies = off;
-- No SMS OTP. Phone is unverified contact metadata, never authentication. Membership is bound to a Supabase
-- (anonymous) auth user on the device; recovery uses a high-entropy recovery code (hash stored).

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id),
  name text not null check (length(name) between 2 and 60),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  created_at timestamptz not null default now()
);
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id),
  customer_id uuid not null references public.customers(id),
  auth_user_id uuid unique,
  member_code text not null unique,
  marketing_consent boolean not null default false,
  terms_accepted_at timestamptz not null default now(),
  recovery_hash text not null unique,
  created_at timestamptz not null default now()
);
alter table public.invoices add constraint invoices_member_fk foreign key (member_id) references public.memberships(id);

create table public.claim_tokens (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.invoices(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references public.memberships(id)
);

create table public.reward_rules (
  version int primary key,
  restaurant_id uuid not null references public.restaurants(id),
  member_discount_bp int not null check (member_discount_bp between 0 and 5000),
  visits_required int not null check (visits_required between 1 and 31),
  min_bill_paise bigint not null check (min_bill_paise >= 0),
  reward_item_name text not null,
  voucher_valid_days int not null check (voucher_valid_days between 1 and 365),
  effective_at timestamptz not null,
  created_by uuid references public.staff(id),
  created_at timestamptz not null default now()
);

-- Append-only ledger: +1 award per invoice, -1 compensating reverse. Never deleted.
create table public.stamp_ledger (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id),
  member_id uuid not null references public.memberships(id),
  kind text not null check (kind in ('award','reverse')),
  delta int not null check (delta in (1, -1)),
  rule_version int not null references public.reward_rules(version),
  paid_date date not null,
  at timestamptz not null default now(),
  unique (invoice_id, kind)
);
create index stamp_ledger_member on public.stamp_ledger (member_id, paid_date);
create trigger stamp_ledger_append_only before update or delete on public.stamp_ledger for each row execute function app.no_update();

create table public.vouchers (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.memberships(id),
  rule_version int not null references public.reward_rules(version),
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  status text not null default 'issued' check (status in ('issued','reserved','redeemed','expired','revoked')),
  item_name text not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  redeemed_invoice_id uuid references public.invoices(id),
  unique (member_id, rule_version, month)
);
alter table public.invoices add constraint invoices_voucher_fk foreign key (voucher_id) references public.vouchers(id);
create table public.redemptions (id uuid primary key default gen_random_uuid(), voucher_id uuid not null unique references public.vouchers(id), invoice_id uuid not null references public.invoices(id), at timestamptz not null default now());

create table public.inbox_messages (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.memberships(id),
  kind text not null,
  title text not null,
  body text not null,
  at timestamptz not null default now(),
  read_at timestamptz
);
create index inbox_member on public.inbox_messages (member_id, at desc);

alter table public.customers enable row level security;
alter table public.memberships enable row level security;
alter table public.claim_tokens enable row level security;
alter table public.reward_rules enable row level security;
alter table public.stamp_ledger enable row level security;
alter table public.vouchers enable row level security;
alter table public.redemptions enable row level security;
alter table public.inbox_messages enable row level security;

-- ---------- helpers ----------
create function app.rule_at(p_at timestamptz) returns public.reward_rules language sql stable as $$
  select * from public.reward_rules where effective_at <= p_at order by version desc limit 1
$$;
create function app.inbox(p_member uuid, p_kind text, p_title text, p_body text) returns void language sql as $$
  insert into public.inbox_messages (member_id, kind, title, body) values (p_member, p_kind, p_title, p_body)
$$;
create function app.visits(p_member uuid, p_month text) returns int language sql stable as $$
  select count(*)::int from (
    select invoice_id from public.stamp_ledger where member_id = p_member and to_char(paid_date, 'YYYY-MM') = p_month group by invoice_id having sum(delta) > 0) x
$$;
create function app.mask_phone(p text) returns text language sql immutable as $$ select '••••••' || right(p, 4) $$;

create function app.member_json(p_member uuid) returns jsonb language sql stable as $$
  select jsonb_build_object('id', m.id, 'name', c.name, 'phoneMasked', app.mask_phone(c.phone), 'memberCode', m.member_code, 'createdAt', m.created_at,
    'marketingConsent', m.marketing_consent, 'stampsThisMonth', app.visits(m.id, to_char(app.ist_date(), 'YYYY-MM')),
    'visitsRequired', (app.rule_at(now())).visits_required,
    'lifetimeStamps', (select count(*) from (select invoice_id from public.stamp_ledger where member_id = m.id group by invoice_id having sum(delta) > 0) x))
  from public.memberships m join public.customers c on c.id = m.customer_id where m.id = p_member
$$;

-- One stamp per settled invoice; at most one qualifying stamp per member per IST day; minimum bill from rule in force at payment.
create function app.award_stamp(p_invoice uuid, p_member uuid) returns text language plpgsql as $$
declare inv public.invoices; rule public.reward_rules; d date; cnt int;
begin
  select * into inv from public.invoices where id = p_invoice;
  if inv.settlement <> 'settled' then return 'NOT_SETTLED'; end if;
  if exists (select 1 from public.stamp_ledger where invoice_id = inv.id and kind = 'award') then return 'ALREADY_STAMPED'; end if;
  rule := app.rule_at(inv.settled_at);
  if inv.total_paise < rule.min_bill_paise then return 'BELOW_MINIMUM'; end if;
  d := app.ist_date(inv.settled_at);
  perform pg_advisory_xact_lock(hashtext('stamp|' || p_member::text || '|' || d::text));
  if exists (select 1 from public.stamp_ledger l where l.member_id = p_member and l.paid_date = d group by l.invoice_id having sum(l.delta) > 0) then return 'SAME_DAY_LIMIT'; end if;
  insert into public.stamp_ledger (invoice_id, member_id, kind, delta, rule_version, paid_date) values (inv.id, p_member, 'award', 1, rule.version, d);
  cnt := app.visits(p_member, to_char(d, 'YYYY-MM'));
  perform app.inbox(p_member, 'stamp', 'Stamp added ⭐', format('Visit %s of %s this month. %s', cnt, rule.visits_required,
    case when cnt >= rule.visits_required then 'Your free ' || rule.reward_item_name || ' unlocks at month-end!' else 'Keep going!' end));
  perform app.enqueue_journeys(p_member, inv.settled_at);
  return null;
end $$;

create function app.current_member() returns public.memberships language sql stable as $$
  select * from public.memberships where auth_user_id = auth.uid() and auth.uid() is not null limit 1
$$;

-- ---------- customer RPCs ----------
create function public.api_claim_paid_bill(p_token text, p_name text, p_phone text, p_marketing boolean, p_request_id text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare ct public.claim_tokens; inv public.invoices; mem public.memberships; cid uuid; rec text := null; phone text; stamp_reason text; rest uuid := (select restaurant_id from public.branches where id = app.default_branch());
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Session required'); end if;
  if (app.current_staff()).id is not null then perform app.err('FORBIDDEN', 'Staff accounts cannot claim customer bills'); end if;
  perform app.rate_limit('claim:' || auth.uid()::text, 20, interval '1 hour');
  select * into ct from public.claim_tokens where token_hash = app.sha256_hex(trim(coalesce(p_token, ''))) for update;
  if not found then perform app.err('NOT_FOUND', 'This bill QR is not valid'); end if;
  select * into inv from public.invoices where id = ct.invoice_id for update;
  if inv.settlement <> 'settled' then perform app.err('PAYMENT_PENDING', 'Bill is not fully paid yet'); end if;
  mem := app.current_member();
  if ct.used_at is not null then
    if mem.id is not null and ct.used_by = mem.id then
      return jsonb_build_object('member', app.member_json(mem.id), 'recoveryCode', null, 'alreadyMember', true, 'stampAwarded', false, 'stampReason', 'ALREADY_STAMPED');
    end if;
    perform app.err('ALREADY_CLAIMED', 'This bill was already claimed');
  end if;
  if ct.expires_at < now() then perform app.err('TOKEN_EXPIRED', 'This bill QR has expired'); end if;
  if inv.member_id is not null then perform app.err('ALREADY_CLAIMED', 'This bill already belongs to a member'); end if;
  if mem.id is null then
    if length(trim(coalesce(p_name, ''))) < 2 then perform app.err('VALIDATION', 'Please enter your name'); end if;
    phone := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
    if length(phone) = 12 and left(phone, 2) = '91' then phone := right(phone, 10); end if;
    if phone !~ '^[6-9][0-9]{9}$' then perform app.err('VALIDATION', 'Enter a valid 10-digit Indian mobile number'); end if;
    rec := app.random_code(4) || '-' || app.random_code(4) || '-' || app.random_code(4) || '-' || app.random_code(4);
    insert into public.customers (restaurant_id, name, phone) values (rest, left(trim(p_name), 60), phone) returning id into cid;
    insert into public.memberships (restaurant_id, customer_id, auth_user_id, member_code, marketing_consent, recovery_hash)
    values (rest, cid, auth.uid(), 'BS' || app.random_code(6), coalesce(p_marketing, false), app.sha256_hex(rec)) returning * into mem;
    perform app.inbox(mem.id, 'welcome', 'Welcome to Biryani Shiz Club 🖤', 'Show your member card at checkout for your member discount and collect a stamp every visit.');
  end if;
  update public.claim_tokens set used_at = now(), used_by = mem.id where id = ct.id;
  update public.invoices set member_id = mem.id where id = inv.id;
  stamp_reason := app.award_stamp(inv.id, mem.id);
  perform app.audit_label('customer', 'loyalty.claim', format('%s → %s', inv.number, mem.member_code));
  return jsonb_build_object('member', app.member_json(mem.id), 'recoveryCode', rec, 'alreadyMember', rec is null, 'stampAwarded', stamp_reason is null, 'stampReason', stamp_reason);
end $$;

create function public.api_customer_home() returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare mem public.memberships := app.current_member();
begin
  if mem.id is null then return null; end if;
  update public.vouchers set status = 'expired' where member_id = mem.id and status = 'issued' and expires_at < now();
  return jsonb_build_object(
    'member', app.member_json(mem.id),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'memberId', v.member_id, 'month', v.month, 'status', v.status, 'itemName', v.item_name, 'expiresAt', v.expires_at, 'ruleVersion', v.rule_version) order by v.issued_at desc) from public.vouchers v where v.member_id = mem.id), '[]'),
    'inbox', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'body', i.body, 'at', i.at, 'read', i.read_at is not null) order by i.at desc) from (select * from public.inbox_messages where member_id = mem.id order by at desc limit 50) i), '[]'),
    'recentBills', coalesce((select jsonb_agg(jsonb_build_object('invoiceNumber', i.number, 'totalPaise', i.total_paise, 'at', coalesce(i.settled_at, i.created_at),
      'stamped', exists (select 1 from public.stamp_ledger l where l.invoice_id = i.id group by l.invoice_id having sum(l.delta) > 0)) order by i.created_at desc)
      from (select * from public.invoices where member_id = mem.id order by created_at desc limit 10) i), '[]'));
end $$;

-- Recovery: binds the membership to the current device session (revoking the old one). Never by phone alone.
create function public.api_recover_member(p_code text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare mem public.memberships;
begin
  if auth.uid() is null then perform app.err('UNAUTHORIZED', 'Session required'); end if;
  perform app.rate_limit('recover:' || auth.uid()::text, 5, interval '1 hour');
  select * into mem from public.memberships where recovery_hash = app.sha256_hex(upper(trim(coalesce(p_code, '')))) for update;
  if not found then perform app.err('UNAUTHORIZED', 'Recovery code not recognised'); end if;
  if exists (select 1 from public.memberships where auth_user_id = auth.uid() and id <> mem.id) then perform app.err('CONFLICT', 'This device already has a different membership — sign out first'); end if;
  update public.memberships set auth_user_id = auth.uid() where id = mem.id;
  update public.device_tokens set revoked_at = now() where member_id = mem.id and revoked_at is null;
  perform app.audit_label('customer', 'loyalty.recover', mem.member_code);
  return public.api_customer_home();
end $$;

create function public.api_mark_inbox_read(p_id uuid) returns void language sql security definer set search_path = public, app, pg_temp as $$
  update public.inbox_messages set read_at = now() where id = p_id and member_id = (app.current_member()).id and read_at is null
$$;
create function public.api_set_marketing_consent(p_value boolean) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare mem public.memberships := app.current_member();
begin
  if mem.id is null then perform app.err('UNAUTHORIZED', 'Not signed in'); end if;
  update public.memberships set marketing_consent = coalesce(p_value, false) where id = mem.id;
  if not coalesce(p_value, false) then
    update public.notification_jobs set status = 'dead_letter', last_error = 'unsubscribed' where member_id = mem.id and category = 'marketing' and status in ('queued','retry_wait');
  end if;
end $$;

-- ---------- staff loyalty RPCs ----------
create function public.api_lookup_member(p_member_code text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('members.view'); mem public.memberships;
begin
  select * into mem from public.memberships where member_code = upper(trim(regexp_replace(coalesce(p_member_code, ''), '^BSMEMBER:', '', 'i')));
  if not found then return null; end if;
  update public.vouchers set status = 'expired' where member_id = mem.id and status = 'issued' and expires_at < now();
  return jsonb_build_object('member', app.member_json(mem.id),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'itemName', v.item_name, 'expiresAt', v.expires_at) order by v.expires_at) from public.vouchers v where v.member_id = mem.id and v.status = 'issued'), '[]'));
end $$;

create function public.api_list_members() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('members.view');
begin
  return coalesce((select jsonb_agg(app.member_json(m.id) order by m.created_at desc) from (select id, created_at from public.memberships order by created_at desc limit 1000) m), '[]');
end $$;

create function app.rule_json(r public.reward_rules) returns jsonb language sql stable as $$
  select jsonb_build_object('version', r.version, 'memberDiscountBp', r.member_discount_bp, 'visitsRequired', r.visits_required, 'minBillPaise', r.min_bill_paise,
    'rewardItemName', r.reward_item_name, 'voucherValidDays', r.voucher_valid_days, 'effectiveAt', r.effective_at)
$$;
create function public.api_reward_rules() returns jsonb language sql stable security definer set search_path = public, app, pg_temp as $$
  select coalesce(jsonb_agg(app.rule_json(r) order by r.version desc), '[]') from public.reward_rules r
$$;
create function public.api_set_reward_rule(p_rule jsonb) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('rewards.manage'); r public.reward_rules; eff timestamptz := (p_rule ->> 'effectiveAt')::timestamptz;
begin
  if eff is null or eff < now() - interval '1 minute' then perform app.err('VALIDATION', 'Rule changes apply from now or a future date (no retroactive changes)'); end if;
  begin
    insert into public.reward_rules (version, restaurant_id, member_discount_bp, visits_required, min_bill_paise, reward_item_name, voucher_valid_days, effective_at, created_by)
    values ((select coalesce(max(version), 0) + 1 from public.reward_rules), (select restaurant_id from public.branches where id = s.branch_id),
      (p_rule ->> 'memberDiscountBp')::int, (p_rule ->> 'visitsRequired')::int, (p_rule ->> 'minBillPaise')::bigint, trim(p_rule ->> 'rewardItemName'),
      (p_rule ->> 'voucherValidDays')::int, eff, s.id) returning * into r;
  exception when check_violation or not_null_violation then perform app.err('VALIDATION', 'Invalid rule values');
  end;
  perform app.audit(s, 'rewards.rule', format('v%s effective %s', r.version, r.effective_at));
  return app.rule_json(r);
end $$;

-- Month-end issuance for a CLOSED month (IST). Re-runnable: unique (member, rule, month) prevents duplicates.
create function app.issue_monthly_rewards(p_month text, p_actor text) returns int language plpgsql as $$
declare rule public.reward_rules; m record; n int := 0; vid uuid;
begin
  if p_month !~ '^[0-9]{4}-[0-9]{2}$' then perform app.err('VALIDATION', 'Month must be YYYY-MM'); end if;
  if p_month >= to_char(app.ist_date(), 'YYYY-MM') then perform app.err('INVALID_STATE', 'Month has not closed yet (IST)'); end if;
  rule := app.rule_at(((p_month || '-28')::date)::timestamp at time zone 'Asia/Kolkata');
  for m in select id from public.memberships loop
    if app.visits(m.id, p_month) >= rule.visits_required then
      insert into public.vouchers (member_id, rule_version, month, item_name, expires_at)
      values (m.id, rule.version, p_month, rule.reward_item_name, now() + make_interval(days => rule.voucher_valid_days))
      on conflict (member_id, rule_version, month) do nothing returning id into vid;
      if vid is not null then
        n := n + 1;
        perform app.inbox(m.id, 'monthly_reward', 'Your free biryani is here 🎉', format('You earned a free %s for %s. Valid %s days — show your card at checkout.', rule.reward_item_name, p_month, rule.voucher_valid_days));
        perform app.enqueue_job(m.id, 'monthly_reward', 'transactional', 'Your free biryani is here 🎉', format('Free %s unlocked for %s', rule.reward_item_name, p_month), 'reward:' || vid, now());
        perform app.enqueue_job(m.id, 'voucher_expiry', 'transactional', 'Your free biryani expires soon', 'Use your voucher in the next 3 days.', 'expiry:' || vid,
          now() + make_interval(days => greatest(rule.voucher_valid_days - 3, 0)));
        vid := null;
      end if;
    end if;
  end loop;
  perform app.audit_label(p_actor, 'rewards.issue_monthly', format('%s: %s voucher(s)', p_month, n));
  return n;
end $$;
create function public.api_issue_monthly_rewards(p_month text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('rewards.manage');
begin
  return jsonb_build_object('issued', app.issue_monthly_rewards(p_month, s.name));
end $$;
