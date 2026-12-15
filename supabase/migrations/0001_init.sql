-- Hubs & Babydoll backend, schema v1.
--
-- Access model
--   * anon (the public site key) can: read hb_products; insert newsletter
--     signups, subscriber/lead rows and pageviews. Every anon insert is
--     column-limited, size-limited and rate-limited per IP inside the database.
--   * Orders are NOT writable by anon. They are created only by the hb-order
--     edge function, which prices the cart on the server.
--   * Everything else (orders, customers, codes, affiliates, logins, studio)
--     is reached only through edge functions using the service-role key, which
--     do their own sign-in and role checks.
--   * RLS is on for every table. A table with no policy is invisible to anon.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------------
create or replace function public.hb_touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- The caller's IP as PostgREST passes it (first x-forwarded-for hop).
create or replace function public.hb_request_ip()
returns text language sql stable set search_path = public as $$
  select coalesce(
    nullif(split_part(coalesce(
      nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
      nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for',
      ''), ',', 1), ''),
    'unknown')
$$;

-- ---------------------------------------------------------------------------
-- rate limiting (login failures, public form and anon insert throttles)
-- ---------------------------------------------------------------------------
create table public.hb_rate_events (
  id         bigint generated always as identity primary key,
  bucket     text not null,
  key        text not null,
  created_at timestamptz not null default now()
);
create index hb_rate_events_lookup on public.hb_rate_events (bucket, key, created_at desc);

-- Trigger body for anon inserts: at most N rows per IP per window.
-- Args: bucket, max, window seconds. Service-role inserts are not limited.
create or replace function public.hb_anon_insert_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_bucket text := tg_argv[0];
  v_max    int  := tg_argv[1]::int;
  v_window int  := tg_argv[2]::int;
  v_ip     text;
  v_n      int;
begin
  -- Inside SECURITY DEFINER, current_user is the owner, so read the caller's
  -- role from the request claims PostgREST sets. Only anon calls are limited.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role', '') <> 'anon' then
    return new;
  end if;
  v_ip := public.hb_request_ip();
  select count(*) into v_n from public.hb_rate_events
   where bucket = v_bucket and key = v_ip
     and created_at > now() - make_interval(secs => v_window);
  if v_n >= v_max then
    raise exception 'Too many requests. Please wait a minute and try again.'
      using errcode = 'P0001';
  end if;
  insert into public.hb_rate_events (bucket, key) values (v_bucket, v_ip);
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- products: the full shop list. Seeded from lib/catalog.ts (seed.sql) so the
-- server always knows real prices; the dashboard edits rows here.
-- ---------------------------------------------------------------------------
create table public.hb_products (
  handle             text primary key check (handle ~ '^[a-z0-9][a-z0-9-]{0,80}$'),
  name               text not null check (char_length(name) between 1 and 200),
  description        text not null default '',
  image              text not null default '',
  image2             text,
  sizes              jsonb not null default '[]'::jsonb check (jsonb_typeof(sizes) = 'array'),
  sort               integer not null default 100,
  active             boolean not null default true,
  shipping_timeframe text,
  updated_by         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create trigger hb_products_touch before update on public.hb_products
  for each row execute function public.hb_touch_updated_at();

-- ---------------------------------------------------------------------------
-- client_leads: orders (written by hb-order only), newsletter subscribers,
-- affiliate applications and general leads.
-- ---------------------------------------------------------------------------
create table public.client_leads (
  id              bigint generated always as identity primary key,
  client          text not null default 'hubsandbabydoll',
  kind            text not null default 'lead' check (kind in ('order', 'subscriber', 'affiliate', 'lead')),
  name            text,
  phone           text,
  email           text,
  service         text,   -- orders: one-line summary shown in the dashboard
  pickup          text,   -- orders: ship-to address or fulfillment method
  message         text,   -- orders: the full order text
  status          text not null default '',   -- '', packed, shipped, delivered, pickup_ready, cancelled
  tracking_number text not null default '',
  -- structured order data, all computed on the server by hb-order
  order_items     jsonb,
  subtotal        numeric(10,2),
  discount        numeric(10,2),
  shipping        numeric(10,2),
  total           numeric(10,2),
  code            text,
  payment_method  text,   -- 'square' | 'later'
  payment_status  text not null default 'unpaid' check (payment_status in ('unpaid', 'pending', 'paid', 'refunded', 'failed')),
  square_order_id text,
  paid_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index client_leads_client_kind_created on public.client_leads (client, kind, created_at desc);
create index client_leads_code on public.client_leads (upper(code)) where code is not null;
create unique index client_leads_square_order on public.client_leads (square_order_id) where square_order_id is not null;

-- ---------------------------------------------------------------------------
-- newsletter, pageviews, marketing consent
-- ---------------------------------------------------------------------------
create table public.newsletter_subscribers (
  id         bigint generated always as identity primary key,
  email      text not null,
  created_at timestamptz not null default now()
);
create index newsletter_subscribers_email on public.newsletter_subscribers (lower(email));

create table public.hb_pageviews (
  id         bigint generated always as identity primary key,
  page       text not null,
  referrer   text,
  session_id text,
  created_at timestamptz not null default now()
);
create index hb_pageviews_created on public.hb_pageviews (created_at desc);
create index hb_pageviews_session on public.hb_pageviews (session_id);

create table public.hb_optins (
  id                     bigint generated always as identity primary key,
  email                  text,
  phone                  text,
  email_opt_in           boolean not null default false,
  sms_opt_in             boolean not null default false,
  sms_consent_disclosure text,
  source                 text,
  ip                     text,
  created_at             timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- discount, referral and affiliate codes
-- ---------------------------------------------------------------------------
create table public.hb_discounts (
  code            text primary key check (code ~ '^[A-Z0-9_-]{2,32}$'),
  kind            text not null check (kind in ('percent', 'amount')),
  value           numeric(10,2) not null check (value >= 0),
  active          boolean not null default true,
  max_uses        integer check (max_uses is null or max_uses >= 0),
  used_count      integer not null default 0,
  min_subtotal    numeric(10,2) not null default 0,
  referrer_email  text,   -- set on customer referral codes
  affiliate_email text,   -- set on affiliate codes
  note            text not null default '',
  updated_by      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index hb_discounts_referrer on public.hb_discounts (lower(referrer_email));
create index hb_discounts_affiliate on public.hb_discounts (lower(affiliate_email));
create trigger hb_discounts_touch before update on public.hb_discounts
  for each row execute function public.hb_touch_updated_at();

create table public.hb_affiliates (
  email           text primary key check (email = lower(email)),
  name            text not null default '',
  social          text not null default '',
  audience        text not null default '',
  notes           text not null default '',
  status          text not null default 'active' check (status in ('active', 'paused', 'removed')),
  commission_rate numeric(5,2) not null default 15 check (commission_rate between 0 and 100),
  cashapp         text not null default '',
  venmo           text not null default '',
  paypal          text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger hb_affiliates_touch before update on public.hb_affiliates
  for each row execute function public.hb_touch_updated_at();

create table public.hb_affiliate_payouts (
  id         bigint generated always as identity primary key,
  email      text not null,
  amount     numeric(10,2) not null check (amount > 0),
  note       text not null default '',
  paid_by    text,
  created_at timestamptz not null default now()
);
create index hb_affiliate_payouts_email on public.hb_affiliate_payouts (lower(email));

-- ---------------------------------------------------------------------------
-- dashboard logins. Passwords are PBKDF2 hashes, never plain text.
-- session_version is bumped on password change / deactivation, which
-- invalidates every session token issued before.
-- ---------------------------------------------------------------------------
create table public.hb_admins (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (char_length(name) between 1 and 80),
  role            text not null check (role in (
                    'owner', 'manager', 'helper', 'editor',
                    'script_writer', 'video_editor', 'distributor', 'analyst')),
  password_hash   text not null,
  email           text,
  active          boolean not null default true,
  session_version integer not null default 1,
  last_login_at   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger hb_admins_touch before update on public.hb_admins
  for each row execute function public.hb_touch_updated_at();

-- ---------------------------------------------------------------------------
-- content studio pipeline
-- ---------------------------------------------------------------------------
create table public.hb_studio_items (
  id               uuid primary key default gen_random_uuid(),
  title            text not null default '',
  caption          text not null default '',
  client_notes     text not null default '',
  editor_notes     text not null default '',
  manager_notes    text not null default '',
  platforms        text[] not null default '{}',
  status           text not null default 'new' check (status in ('new', 'editing', 'ready', 'scheduled', 'posted')),
  file_path        text not null,
  edited_file_path text,
  content_type     text not null default '',
  size_bytes       bigint not null default 0,
  uploaded_by      text not null default '',
  updated_by       text not null default '',
  scheduled_at     timestamptz,
  posted_at        timestamptz,
  batch            text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index hb_studio_items_created on public.hb_studio_items (created_at desc);
create trigger hb_studio_items_touch before update on public.hb_studio_items
  for each row execute function public.hb_touch_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: on everywhere
-- ---------------------------------------------------------------------------
alter table public.hb_products             enable row level security;
alter table public.client_leads            enable row level security;
alter table public.newsletter_subscribers  enable row level security;
alter table public.hb_pageviews            enable row level security;
alter table public.hb_optins               enable row level security;
alter table public.hb_discounts            enable row level security;
alter table public.hb_affiliates           enable row level security;
alter table public.hb_affiliate_payouts    enable row level security;
alter table public.hb_admins               enable row level security;
alter table public.hb_studio_items         enable row level security;
alter table public.hb_rate_events          enable row level security;

-- Start from nothing for the public roles, then grant back the minimum.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;

-- Shop: anyone can read products (hidden ones too, so the dashboard can show
-- them for unhiding). Nothing sensitive is in this table.
grant select on public.hb_products to anon;
create policy hb_products_public_read on public.hb_products
  for select to anon using (true);

-- Newsletter / general leads only. Never orders, never status columns.
grant insert (client, kind, name, phone, email, service, message)
  on public.client_leads to anon;
create policy client_leads_public_insert on public.client_leads
  for insert to anon
  with check (
    client = 'hubsandbabydoll'
    and kind in ('subscriber', 'lead')
    and char_length(coalesce(name, '')) <= 200
    and char_length(coalesce(phone, '')) <= 40
    and char_length(coalesce(email, '')) <= 254
    and char_length(coalesce(service, '')) <= 200
    and char_length(coalesce(message, '')) <= 1000
  );
create trigger client_leads_anon_limit before insert on public.client_leads
  for each row execute function public.hb_anon_insert_limit('anon_lead', '5', '600');

grant insert (email) on public.newsletter_subscribers to anon;
create policy newsletter_public_insert on public.newsletter_subscribers
  for insert to anon
  with check (email ~ '^\S+@\S+\.\S+$' and char_length(email) <= 254);
create trigger newsletter_anon_limit before insert on public.newsletter_subscribers
  for each row execute function public.hb_anon_insert_limit('anon_newsletter', '5', '600');

grant insert (page, referrer, session_id) on public.hb_pageviews to anon;
create policy pageviews_public_insert on public.hb_pageviews
  for insert to anon
  with check (
    char_length(page) between 1 and 300
    and char_length(coalesce(referrer, '')) <= 200
    and char_length(coalesce(session_id, '')) <= 64
  );
create trigger pageviews_anon_limit before insert on public.hb_pageviews
  for each row execute function public.hb_anon_insert_limit('anon_pageview', '120', '600');

-- The limit trigger runs as its owner, so anon needs no access to
-- hb_rate_events and no execute grant on the helper functions.

-- No anon policies on hb_optins, hb_discounts, hb_affiliates,
-- hb_affiliate_payouts, hb_admins, hb_studio_items, hb_rate_events.

-- ---------------------------------------------------------------------------
-- SQL helpers used by the edge functions (service role only)
-- ---------------------------------------------------------------------------

-- Website analytics for the dashboard.
create or replace function public.hb_analytics()
returns jsonb
language sql stable security definer set search_path = public as $$
  with
  bounds as (
    select
      now() - interval '7 days' as week_start,
      now() - interval '30 days' as month_start,
      (date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York') as day_start
  ),
  totals as (
    select
      count(*) as total_views,
      count(*) filter (where created_at >= (select week_start from bounds)) as week_views,
      count(*) filter (where created_at >= (select day_start from bounds)) as today_views
    from public.hb_pageviews
  ),
  sessions as (
    select session_id, count(*) as pages
    from public.hb_pageviews
    where created_at >= (select month_start from bounds) and session_id is not null
    group by session_id
  ),
  bounce as (
    select coalesce(
      (count(*) filter (where pages = 1))::numeric / nullif(count(*), 0), 0) as rate
    from sessions
  ),
  top_pages as (
    select page, count(*) as views
    from public.hb_pageviews
    where created_at >= (select month_start from bounds)
    group by page order by views desc limit 5
  ),
  top_refs as (
    select coalesce(nullif(referrer, ''), 'Direct') as referrer, count(*) as visits
    from public.hb_pageviews
    where created_at >= (select month_start from bounds)
    group by 1 order by visits desc limit 5
  )
  select jsonb_build_object(
    'totalViews', (select total_views from totals),
    'weekViews',  (select week_views from totals),
    'todayViews', (select today_views from totals),
    'bounceRate', round((select rate from bounce), 4),
    'topPages',   coalesce((select jsonb_agg(jsonb_build_object('page', page, 'views', views)) from top_pages), '[]'::jsonb),
    'topReferrers', coalesce((select jsonb_agg(jsonb_build_object('referrer', referrer, 'visits', visits)) from top_refs), '[]'::jsonb)
  );
$$;

-- Claim one use of a code, atomically, never past max_uses.
create or replace function public.hb_claim_discount(p_code text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  update public.hb_discounts
     set used_count = used_count + 1
   where code = upper(p_code)
     and active
     and (max_uses is null or used_count < max_uses);
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Give a use back (when an order insert fails after the claim).
create or replace function public.hb_release_discount(p_code text)
returns void
language sql security definer set search_path = public as $$
  update public.hb_discounts
     set used_count = greatest(used_count - 1, 0)
   where code = upper(p_code);
$$;

-- Postgres grants EXECUTE to PUBLIC on new functions, and the revoke above ran
-- before these functions existed. Revoke again now so anon cannot call them
-- through /rest/v1/rpc.
revoke all on function public.hb_analytics() from public, anon, authenticated;
revoke all on function public.hb_claim_discount(text) from public, anon, authenticated;
revoke all on function public.hb_release_discount(text) from public, anon, authenticated;

grant execute on function public.hb_analytics() to service_role;
grant execute on function public.hb_claim_discount(text) to service_role;
grant execute on function public.hb_release_discount(text) to service_role;

-- ---------------------------------------------------------------------------
-- storage buckets
--   site-assets     public   product photos uploaded from the dashboard
--   studio-uploads  private  raw + edited videos; hb-studio hands out
--                            short-lived signed links
-- No storage policies are added, so only the service role can write.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('site-assets', 'site-assets', true, 8388608,
    array['image/jpeg', 'image/png', 'image/webp']),
  ('studio-uploads', 'studio-uploads', false, 524288000,
    array['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
