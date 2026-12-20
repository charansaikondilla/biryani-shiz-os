-- 006 Notification consent, device tokens, outbox, campaigns, print jobs.
set check_function_bodies = off;

create table public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.memberships(id),
  token text not null unique,
  platform text not null default 'web',
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table public.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.memberships(id),
  kind text not null,
  category text not null check (category in ('transactional','marketing')),
  title text not null,
  body text not null,
  template_version int not null default 1,
  dedupe_key text not null unique,
  due_at timestamptz not null,
  status text not null default 'queued' check (status in ('queued','leased','succeeded','retry_wait','dead_letter')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  accepted_count int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index notification_jobs_due on public.notification_jobs (status, next_attempt_at) where status in ('queued','retry_wait','leased');

create table public.campaigns (id uuid primary key default gen_random_uuid(), title text not null, body text not null, created_by uuid references public.staff(id), created_at timestamptz not null default now(), queued int not null default 0, skipped int not null default 0);

create table public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  kind text not null check (kind in ('kot','invoice','receipt','token')),
  ref_id uuid not null,
  status text not null default 'queued' check (status in ('queued','printed','failed','needs_review')),
  copies int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid references public.staff(id),
  resolved_at timestamptz
);
create index print_jobs_branch on public.print_jobs (branch_id, created_at desc);

alter table public.device_tokens enable row level security;
alter table public.notification_jobs enable row level security;
alter table public.campaigns enable row level security;
alter table public.print_jobs enable row level security;

-- ---------- outbox ----------
create function app.enqueue_job(p_member uuid, p_kind text, p_category text, p_title text, p_body text, p_dedupe text, p_due timestamptz) returns void language sql as $$
  insert into public.notification_jobs (member_id, kind, category, title, body, dedupe_key, due_at, next_attempt_at)
  values (p_member, p_kind, p_category, p_title, p_body, p_dedupe, p_due, p_due) on conflict (dedupe_key) do nothing
$$;

-- After every qualifying visit: cancel stale return reminders, schedule new ones.
create function app.enqueue_journeys(p_member uuid, p_visit timestamptz) returns void language plpgsql as $$
begin
  update public.notification_jobs set status = 'dead_letter', last_error = 'stale: member returned'
    where member_id = p_member and kind in ('return_7d','offer_15d') and status in ('queued','retry_wait') and created_at < p_visit;
  perform app.enqueue_job(p_member, 'stamp', 'transactional', 'Stamp added ⭐', 'Your visit was stamped. Open your card to see progress.', 'stamp:' || p_member || ':' || p_visit, now());
  perform app.enqueue_job(p_member, 'return_7d', 'marketing', 'We miss you 🍗', 'Your next stamp is one biryani away.', 'return7:' || p_member || ':' || app.ist_date(p_visit), p_visit + interval '7 days');
  perform app.enqueue_job(p_member, 'offer_15d', 'marketing', 'A little something for you', 'Come back this week — your club discount is waiting.', 'offer15:' || p_member || ':' || app.ist_date(p_visit), p_visit + interval '15 days');
end $$;

-- Worker (Edge Function `push-worker`, service role): lease a bounded batch with SKIP LOCKED.
-- Re-checks consent, IST window (11:30–19:00), weekly marketing cap (2), staleness and voucher state immediately before send.
create function public.svc_lease_notification_jobs(p_batch int default 100) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare j public.notification_jobs; out jsonb := '[]'; ist time := (now() at time zone 'Asia/Kolkata')::time; mem public.memberships; sent7 int; next_window timestamptz; toks jsonb;
begin
  update public.notification_jobs set status = 'retry_wait', lease_until = null where status = 'leased' and lease_until < now();
  for j in select * from public.notification_jobs where status in ('queued','retry_wait') and next_attempt_at <= now()
           order by next_attempt_at limit least(greatest(p_batch, 1), 500) for update skip locked loop
    select * into mem from public.memberships where id = j.member_id;
    if j.due_at < now() - interval '3 days' then
      update public.notification_jobs set status = 'dead_letter', last_error = 'expired' where id = j.id; continue;
    end if;
    if j.kind = 'voucher_expiry' and not exists (select 1 from public.vouchers where 'expiry:' || id = j.dedupe_key and status = 'issued') then
      update public.notification_jobs set status = 'dead_letter', last_error = 'voucher no longer active' where id = j.id; continue;
    end if;
    if j.category = 'marketing' then
      if not mem.marketing_consent then update public.notification_jobs set status = 'dead_letter', last_error = 'no consent' where id = j.id; continue; end if;
      if ist < time '11:30' or ist >= time '19:00' then
        next_window := ((app.ist_date() + case when ist >= time '19:00' then 1 else 0 end) + time '11:30') at time zone 'Asia/Kolkata';
        update public.notification_jobs set status = 'retry_wait', next_attempt_at = next_window where id = j.id; continue;
      end if;
      select count(*) into sent7 from public.notification_jobs where member_id = j.member_id and category = 'marketing' and status = 'succeeded' and sent_at > now() - interval '7 days';
      if sent7 >= 2 then update public.notification_jobs set status = 'retry_wait', next_attempt_at = now() + interval '1 day' where id = j.id; continue; end if;
    end if;
    select coalesce(jsonb_agg(token), '[]') into toks from public.device_tokens where member_id = j.member_id and revoked_at is null;
    if j.kind not in ('stamp','welcome') then perform app.inbox(j.member_id, j.kind, j.title, j.body); end if;
    if jsonb_array_length(toks) = 0 then
      update public.notification_jobs set status = 'succeeded', sent_at = now(), last_error = 'inbox only (no device)' where id = j.id; continue;
    end if;
    update public.notification_jobs set status = 'leased', lease_until = now() + interval '2 minutes', attempts = attempts + 1 where id = j.id;
    out := out || jsonb_build_object('id', j.id, 'title', j.title, 'body', j.body, 'kind', j.kind, 'tokens', toks, 'collapseKey', j.kind);
  end loop;
  return out;
end $$;

create function public.svc_complete_notification_job(p_id uuid, p_accepted int, p_error text, p_invalid_tokens text[]) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare j public.notification_jobs;
begin
  update public.device_tokens set revoked_at = now() where token = any(coalesce(p_invalid_tokens, '{}'));
  select * into j from public.notification_jobs where id = p_id for update;
  if p_error is null then
    update public.notification_jobs set status = 'succeeded', sent_at = now(), accepted_count = coalesce(p_accepted, 0), lease_until = null where id = p_id;
  elsif j.attempts >= 6 then
    update public.notification_jobs set status = 'dead_letter', last_error = p_error, lease_until = null where id = p_id;
  else -- exponential backoff with full jitter, capped at 1h
    update public.notification_jobs set status = 'retry_wait', last_error = p_error, lease_until = null,
      next_attempt_at = now() + make_interval(secs => floor(random() * least(3600, 30 * power(2, greatest(j.attempts - 1, 0))))) where id = p_id;
  end if;
end $$;

create function public.api_register_device_token(p_token text, p_platform text) returns void language plpgsql security definer set search_path = public, app, pg_temp as $$
declare mem public.memberships := app.current_member();
begin
  if mem.id is null then perform app.err('UNAUTHORIZED', 'Join the club first'); end if;
  if length(coalesce(p_token, '')) < 20 then perform app.err('VALIDATION', 'Invalid token'); end if;
  insert into public.device_tokens (member_id, token, platform) values (mem.id, p_token, left(coalesce(p_platform, 'web'), 20))
  on conflict (token) do update set member_id = excluded.member_id, revoked_at = null;
end $$;

create function public.api_schedule_campaign(p_title text, p_body text) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('campaigns.manage'); cid uuid; q int := 0; k int := 0; m record; ist time := (now() at time zone 'Asia/Kolkata')::time;
begin
  if coalesce(trim(p_title), '') = '' or coalesce(trim(p_body), '') = '' then perform app.err('VALIDATION', 'Title and message required'); end if;
  insert into public.campaigns (title, body, created_by) values (left(trim(p_title), 60), left(trim(p_body), 200), s.id) returning id into cid;
  for m in select id, marketing_consent from public.memberships loop
    if not m.marketing_consent or ist < time '11:30' or ist >= time '19:00'
       or (select count(*) from public.notification_jobs where member_id = m.id and category = 'marketing' and status in ('succeeded','leased') and coalesce(sent_at, now()) > now() - interval '7 days') >= 2 then
      k := k + 1;
    else
      perform app.enqueue_job(m.id, 'campaign', 'marketing', left(trim(p_title), 60), left(trim(p_body), 200), 'campaign:' || cid || ':' || m.id, now());
      q := q + 1;
    end if;
  end loop;
  update public.campaigns set queued = q, skipped = k where id = cid;
  perform app.audit(s, 'campaign.send', format('%s: %s queued, %s skipped', p_title, q, k));
  return jsonb_build_object('queued', q, 'skipped', k);
end $$;

-- ---------- print jobs ----------
create function app.print_json(p public.print_jobs) returns jsonb language sql stable as $$
  select jsonb_build_object('id', p.id, 'kind', p.kind, 'refId', p.ref_id, 'status', p.status, 'copies', p.copies, 'at', p.created_at)
$$;

-- Reprints reuse the same invoice; a receipt reprint re-issues the claim QR (old token stops working).
create function public.api_print_job(p_kind text, p_ref_id uuid) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('print'); pj public.print_jobs; inv public.invoices; raw text; res jsonb;
begin
  if p_kind not in ('kot','invoice','receipt','token') then perform app.err('VALIDATION', 'Unknown print type'); end if;
  insert into public.print_jobs (branch_id, kind, ref_id, copies, created_by)
  values (s.branch_id, p_kind, p_ref_id, (select count(*) from public.print_jobs where kind = p_kind and ref_id = p_ref_id), s.id) returning * into pj;
  res := app.print_json(pj);
  if p_kind = 'receipt' then
    select * into inv from public.invoices where id = p_ref_id and branch_id = s.branch_id;
    if inv.settlement = 'settled' and inv.member_id is null and not exists (select 1 from public.claim_tokens where invoice_id = inv.id and used_at is not null) then
      raw := app.random_code(24);
      insert into public.claim_tokens (invoice_id, token_hash, expires_at) values (inv.id, app.sha256_hex(raw), now() + interval '72 hours')
        on conflict (invoice_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at;
      res := res || jsonb_build_object('invoice', app.invoice_json(inv.id, raw));
    end if;
  end if;
  perform app.audit(s, 'print.queue', p_kind || case when pj.copies > 0 then ' (COPY)' else '' end);
  return res;
end $$;

create function public.api_list_print_jobs() returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('print');
begin
  return coalesce((select jsonb_agg(app.print_json(p) order by p.created_at desc) from (select * from public.print_jobs where branch_id = s.branch_id order by created_at desc limit 50) p), '[]');
end $$;

create function public.api_resolve_print_job(p_id uuid, p_printed boolean) returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare s public.staff := app.require('print'); pj public.print_jobs;
begin
  update public.print_jobs set status = case when p_printed then 'printed' else 'needs_review' end, resolved_at = now()
    where id = p_id and branch_id = s.branch_id returning * into pj;
  if pj.id is null then perform app.err('NOT_FOUND', 'Print job not found'); end if;
  perform app.audit(s, 'print.resolve', pj.kind || ' → ' || pj.status);
  return app.print_json(pj);
end $$;
