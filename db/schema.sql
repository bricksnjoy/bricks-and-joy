-- ============================================================================
-- BRICK'S & JOY — DATABASE SCHEMA (self-hosted PostgreSQL)
--
-- This replaces supabase_schema.sql. Two things are deliberately different:
--
--   1. `auth.users` is gone. Supabase kept accounts in a schema we did not own;
--      here they live in `app_users`, an ordinary table this file creates, and
--      every `created_by` / profile reference points at it instead.
--
--   2. Row Level Security is gone. RLS only works when the browser talks to the
--      database directly, which is exactly what we stopped doing — the browser
--      now talks to our API, and the API holds the one database password. Who
--      may read or write what is decided in server/policies.js, which mirrors
--      the old policies and tightens the two that were too loose (see the notes
--      in that file).
--
-- Everything is idempotent: running this file again on a live database is safe
-- and is how upgrades are applied.
--
--   psql "$DATABASE_URL" -f db/schema.sql
-- ============================================================================

create extension if not exists pgcrypto;   -- gen_random_uuid() on PG 12
create extension if not exists citext;     -- case-insensitive email

-- ── ACCOUNTS ────────────────────────────────────────────────────────────────
-- Staff sign into the back office; customers sign into the shop. Same table,
-- separated by `role`, because a person is a person — but the API never lets a
-- customer touch a back-office table.
create table if not exists app_users (
  id            uuid primary key default gen_random_uuid(),
  email         citext unique not null,
  password_hash text,                      -- null for Google-only accounts
  role          text not null default 'customer',   -- staff | customer
  full_name     text,
  provider      text default 'password',   -- password | google
  metadata      jsonb default '{}'::jsonb, -- mirrors Supabase's user_metadata
  confirmed_at  timestamptz,
  last_sign_in  timestamptz,
  created_at    timestamptz default now()
);
create index if not exists app_users_role_idx on app_users(role);

-- One-time tokens for "forgot password" emails.
create table if not exists password_resets (
  token      text primary key,
  user_id    uuid references app_users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz default now()
);
create index if not exists password_resets_user_idx on password_resets(user_id);

-- Refresh tokens, so a signed-in session survives a browser restart without
-- keeping a long-lived access token lying around in storage.
create table if not exists auth_sessions (
  token      text primary key,
  user_id    uuid references app_users(id) on delete cascade,
  expires_at timestamptz not null,
  user_agent text,
  created_at timestamptz default now()
);
create index if not exists auth_sessions_user_idx on auth_sessions(user_id);
-- Staff who signed in on the shop, without the secret code: a shopper there, and
-- nothing in the back office (server/auth.js, asShopper)
alter table auth_sessions add column if not exists shop_only boolean not null default false;

-- ── CUSTOMERS ───────────────────────────────────────────────────────────────
create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text,
  instagram text,
  phone text,
  address text,
  landmark text,
  notes text,
  created_at timestamptz default now(),
  created_by uuid references app_users(id) on delete set null
);

-- ── SUPPLIERS ───────────────────────────────────────────────────────────────
create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_name text,
  email text,
  phone text,
  address text,
  notes text,
  payment_terms text,                -- "Net 30" etc. — shown as the Terms badge on Vendors
  currency text default 'MVR',       -- what this supplier invoices in
  is_overseas boolean default false,
  created_at timestamptz default now()
);

-- ── PRODUCTS (inventory) ────────────────────────────────────────────────────
create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null,
  age_range text,
  brand text,
  supplier_id uuid references suppliers(id) on delete set null,
  sku text,
  stock_qty integer default 0,
  low_stock_threshold integer default 10,
  cost_price numeric(10,2) default 0,
  sell_price numeric(10,2) default 0,
  description text,
  -- shop-facing fields
  safety_warnings text,
  battery text,
  materials text,
  video_url text,
  featured boolean default false,
  badge text,
  sale_price numeric(10,2),
  images jsonb,
  photo_url text,
  barcode text,
  pieces integer,
  sizes text,
  weight text,
  dimensions text,
  tags text,
  discontinued boolean default false,
  -- the same toy in several sizes: each size is its own product, these say
  -- which family it belongs to and which member it is
  variant_group text,
  variant_label text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists products_variant_group_idx on products(variant_group);

-- ── ORDERS (sales to customers) ─────────────────────────────────────────────
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id) on delete set null,
  customer_name text,
  product_id uuid references products(id) on delete set null,
  product_name text,
  qty integer not null default 1,
  unit_price numeric(10,2) not null default 0,
  total_price numeric(10,2) generated always as (qty * unit_price) stored,
  channel text default 'Retail store',
  status text default 'pending',
  order_date date default current_date,
  delivery_person text,
  delivery_date date,
  delivery_time text,
  fulfilment text default 'delivery',        -- delivery | pickup
  notes text,
  -- invoicing and payment
  invoice_number text,
  payment_status text default 'unpaid',
  payment_method text,
  paid_at timestamptz,
  transfer_reference text,
  transfer_slip_url text,
  transfer_payer text,
  transfer_amount numeric,
  transfer_date date,
  transfer_time text,
  -- charges carried on the invoice
  discount numeric default 0,
  delivery_fee numeric default 0,
  delivery_fee_covered boolean default false,
  special_request text,
  special_request_cost numeric default 0,
  special_request_covered boolean default false,
  -- money handed back
  refund_amount numeric,
  refunded_on date,
  refund_method text,
  refund_reference text,
  -- stock leaves inventory at dispatch, not at order creation
  stock_deducted boolean default false,
  created_at timestamptz default now(),
  created_by uuid references app_users(id) on delete set null,
  created_by_email text
);
create index if not exists orders_invoice_idx on orders(invoice_number);
create index if not exists orders_customer_idx on orders(customer_id);

-- ── PURCHASE ORDERS (buying from suppliers) ─────────────────────────────────
create table if not exists purchase_orders (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references suppliers(id) on delete set null,
  supplier_name text,
  product_id uuid references products(id) on delete set null,
  product_name text,
  qty integer not null default 1,
  unit_cost numeric(10,2) not null default 0,
  total_cost numeric(10,2) generated always as (qty * unit_cost) stored,
  status text default 'pending',
  order_date date default current_date,
  expected_date date,
  notes text,
  batch_id text,
  batch_no text,
  cost_type text,                    -- 'extra' = freight/duty/fees, not goods
  image_url text,
  slip_url text,                     -- the payment slip shown on a batch order
  stock_added boolean default false,
  created_at timestamptz default now(),
  created_by uuid references app_users(id) on delete set null
);
create index if not exists purchase_orders_batch_idx on purchase_orders(batch_id);

-- ── EXPENSES ────────────────────────────────────────────────────────────────
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  description text not null,
  category text not null,
  amount numeric(10,2) not null default 0,
  currency text default 'MVR',
  paid_from text default 'bank',     -- bank | cash
  expense_date date default current_date,
  slips jsonb default '[]'::jsonb,
  reference text,
  created_at timestamptz default now(),
  created_by uuid references app_users(id) on delete set null
);

-- ── EMAIL CONTACTS ──────────────────────────────────────────────────────────
create table if not exists email_contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  role text,
  phone text,
  created_at timestamptz default now()
);

-- ── SUPPLIER PRODUCT CATALOG ────────────────────────────────────────────────
create table if not exists supplier_products (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references suppliers(id) on delete cascade,
  supplier_name text,
  product_name text not null,
  sku text,
  category text,
  price numeric(10,2),
  unit text default 'piece',
  barcode text,
  notes text,
  custom_fields jsonb,
  is_favorite boolean default false,
  -- Three fields typed in against catalog lines over the years. Nothing in the
  -- app reads them today, but they are somebody's work and the move is not the
  -- place to quietly throw them away.
  product_id uuid,                   -- the inventory product this line became
  supplier_sku text,                 -- the supplier's own code for it
  moq numeric,                       -- minimum order quantity
  cost_price numeric,
  -- the supplier's price as it was actually quoted, in dollars. A later change
  -- to the dollar rate re-prices cost_price from this; rows entered directly in
  -- MVR leave it null and are never re-priced.
  cost_usd numeric,
  sell_price numeric,
  brand text,
  age_range text,
  pieces integer,
  sizes text,
  weight text,
  dimensions text,
  description text,
  tags text,
  image_url text,
  created_at timestamptz default now()
);

-- ── CATEGORIES ──────────────────────────────────────────────────────────────
create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  color text default '#FFA500',
  created_at timestamptz default now()
);

-- ── SEASONAL CAMPAIGN PLANS (Planning tab) ──────────────────────────────────
create table if not exists campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  occasion_date date not null,
  emoji text,
  lead_days int default 90,
  notify_email text,
  recurring boolean default true,
  plan jsonb,
  last_notified_year int,
  notified_30_year int,
  created_at timestamptz default now()
);

-- ── EVENTS & GIVEAWAYS ──────────────────────────────────────────────────────
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text default 'idea',            -- idea | planned | done
  platform text,
  event_date date,
  prep_date date,
  description text,
  impressions int default 0,
  reach int default 0,
  likes int default 0,
  comments int default 0,
  shares int default 0,
  saves int default 0,
  followers int default 0,
  results_notes text,
  cash_amount numeric(10,2) default 0,
  cash_items jsonb,
  cash_category text default 'Promotions',
  cash_expense_id uuid,
  product_cost numeric(10,2) default 0,
  images jsonb,
  created_at timestamptz default now(),
  created_by uuid references app_users(id) on delete set null
);

create table if not exists event_giveaways (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references events(id) on delete cascade,
  product_id uuid references products(id) on delete set null,
  product_name text,
  qty int not null default 1,
  unit_cost numeric(10,2) default 0,
  expense_id uuid,
  created_at timestamptz default now()
);

-- ── SUPPLIER PAYMENTS ───────────────────────────────────────────────────────
create table if not exists supplier_payments (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid references purchase_orders(id) on delete cascade,
  supplier_id uuid references suppliers(id) on delete set null,
  supplier_name text,
  amount numeric(10,2) not null,
  payment_date date default current_date,
  payment_method text default 'Bank Transfer',
  -- one payment can be several bank transfers: every reference joined with
  -- commas here (so search and reconciliation matching keep working), and each
  -- one separately in payment_references. ("references" is a reserved word.)
  reference text,
  payment_references jsonb default '[]'::jsonb,
  slips jsonb default '[]'::jsonb,
  notes text,
  batch_no text,
  created_at timestamptz default now()
);

-- ── STAFF PROFILES ──────────────────────────────────────────────────────────
create table if not exists profiles (
  id uuid primary key references app_users(id) on delete cascade,
  full_name text,
  role text default 'staff',
  created_at timestamptz default now()
);

-- Give every new account a profile row, the way the Supabase trigger did.
create or replace function handle_new_user() returns trigger
language plpgsql as $$
begin
  insert into profiles (id, full_name, role)
  values (new.id, coalesce(new.full_name, new.metadata->>'full_name'), new.role)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_app_user_created on app_users;
create trigger on_app_user_created
  after insert on app_users
  for each row execute procedure handle_new_user();

-- ── ORDER ANALYSIS ──────────────────────────────────────────────────────────
-- The planning phase between the supplier catalog and a batch order. Kept in
-- its own tables on purpose: nothing here reaches purchase_orders (and
-- therefore accounting) until an analysis is explicitly converted.
create table if not exists order_analyses (
  id uuid primary key default gen_random_uuid(),
  name text,
  supplier_id uuid,
  supplier_name text,
  status text default 'draft',                 -- draft | converted
  notes text,
  extra_costs jsonb default '[]'::jsonb,       -- [{ type, label, amount }]
  target_margin numeric default 40,
  -- each draft locks its own dollar rate, so a later change in Settings cannot
  -- silently re-price a batch that has already been costed
  usd_rate numeric default 15.42,
  batch_id text,
  batch_no text,
  converted_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists order_analysis_items (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid references order_analyses(id) on delete cascade,
  source text default 'catalog',               -- catalog | inventory | manual
  supplier_product_id uuid,
  product_id uuid,
  product_name text not null,
  sku text,
  category text,
  brand text,
  image_url text,
  qty integer default 1,
  unit_cost numeric default 0,
  sell_price numeric default 0,
  current_stock numeric,
  sizes text,
  notes text,
  sort_order integer default 0,
  created_at timestamptz default now()
);
create index if not exists order_analysis_items_analysis_idx on order_analysis_items(analysis_id);
create index if not exists order_analyses_status_idx on order_analyses(status);

-- ── LOANS ───────────────────────────────────────────────────────────────────
create table if not exists loans (
  id uuid primary key default gen_random_uuid(),
  lender text,                                 -- joined names, kept for reports
  lenders jsonb default '[]'::jsonb,           -- a loan can come from several people
  amount numeric(10,2) default 0,
  purpose text,
  monthly_payment numeric(10,2) default 0,
  taken_on date default current_date,
  received_date date,                          -- when the money actually landed
  tenure_months integer,
  grace_months integer default 0,
  profit_rate numeric default 0,
  rate_type text default 'flat',               -- flat | reducing | fixed | none
  total_payable numeric,
  reference text,
  status text default 'active',                -- active | closed
  payment_day integer default 28,
  monthly_auto boolean default true,
  slips jsonb default '[]'::jsonb,             -- agreement documents
  received_slips jsonb default '[]'::jsonb,    -- disbursement slip
  notes text,
  created_at timestamptz default now()
);

create table if not exists loan_payments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid references loans(id) on delete cascade,
  amount numeric(10,2) default 0,
  principal numeric,
  profit numeric,
  method text,
  account text,
  reference text,
  due_date date,                               -- which instalment it covers
  paid_on date default current_date,
  paid_time text,                              -- tells apart two same-day, same-amount payments
  slips jsonb default '[]'::jsonb,
  notes text,
  created_at timestamptz default now()
);
create index if not exists loan_payments_loan_idx on loan_payments(loan_id);

-- ── AUDIT LOG ───────────────────────────────────────────────────────────────
-- Append-only: the API refuses updates and deletes on this table.
create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  user_email text,
  action text,          -- create | update | delete | cancel | return | payment | stock
  entity text,          -- order | product | purchase_order | customer | vendor | catalog
  entity_label text,
  details jsonb,
  at timestamptz default now()
);
create index if not exists audit_log_at_idx on audit_log(at desc);

-- ── SECURITY REPORTS ────────────────────────────────────────────────────────
-- What the browser's security policy would have blocked.
--
-- The Content-Security-Policy in deploy/Caddyfile runs in Report-Only mode:
-- browsers report what the policy WOULD stop, and let it through anyway. Those
-- reports arrive at /api/csp-report and land here, so the Security page in the
-- back office can show them instead of them living only in a server log nobody
-- opens.
--
-- One row per distinct problem, not per occurrence. A page that trips the
-- policy trips it on every single load, so the same violation would otherwise
-- write thousands of identical rows a day; the unique index below turns a
-- repeat into hits = hits + 1 and a new last_seen.
--
-- Written only by the server, never through the API's query layer — which is
-- why policies.js gives this table no insert policy at all.
create table if not exists security_reports (
  id uuid primary key default gen_random_uuid(),
  directive text not null,          -- which rule: script-src, img-src, …
  blocked_uri text not null,        -- where it wanted to load from, or 'inline'
  document_uri text,                -- the page it happened on
  hits integer not null default 1,
  first_seen timestamptz default now(),
  last_seen timestamptz default now(),
  acknowledged boolean not null default false,
  acknowledged_by text,
  acknowledged_at timestamptz
);
create unique index if not exists security_reports_key_idx on security_reports(directive, blocked_uri);
create index if not exists security_reports_last_idx on security_reports(last_seen desc);

-- ── RECONCILIATION ──────────────────────────────────────────────────────────
create table if not exists reconciliations (
  id uuid primary key default gen_random_uuid(),
  account text,
  period_start date,
  period_end date,
  statement_in numeric default 0,
  statement_out numeric default 0,
  opening_balance numeric,
  closing_balance numeric default 0,
  book_balance numeric,
  matched_count integer default 0,
  unmatched_count integer default 0,
  cleared jsonb default '[]'::jsonb,   -- ids of the book entries this cleared
  lines jsonb default '[]'::jsonb,     -- every statement line, so it can be reopened
  created_at timestamptz default now()
);

-- Book entries settled by hand as "won't appear on the bank statement".
create table if not exists settled_entries (
  book_id text primary key,            -- e.g. 'expense:123'
  reason text,
  created_at timestamptz default now()
);

-- Small key/value store for single settings that must sync across devices
-- (reconciliation start date, sidebar order).
create table if not exists app_settings (
  key text primary key,
  value jsonb,
  updated_at timestamptz default now()
);

-- The Telegram bot that posts new orders in the owners' group. One row. It holds
-- the bot's token, so only the server reads it: never add it to policies.js.
create table if not exists telegram_bot (
  id int primary key default 1 check (id = 1),
  token text not null,
  username text not null,
  link_code text not null,
  chat_id text,
  chat_title text,
  updated_at timestamptz default now()
);
-- The topic of the group the orders go in; none means General
alter table telegram_bot add column if not exists topic_id bigint;
alter table telegram_bot add column if not exists topic_name text;

-- The message about each order in the Telegram group, so that it can be edited
-- as the order moves on (server/lib/orderPost.js). The server's own: it holds
-- customers' details, and is emptied after 60 days.
create table if not exists telegram_posts (
  invoice text primary key,
  chat_id text not null,
  message_id bigint not null,
  body text not null,
  shown text not null,
  posted_at timestamptz default now(),
  done boolean not null default false
);
-- An order is written here before it is posted, and tried again until it gets through
alter table telegram_posts alter column chat_id drop not null;
alter table telegram_posts alter column message_id drop not null;
alter table telegram_posts alter column shown drop not null;
alter table telegram_posts add column if not exists tries int not null default 0;
alter table telegram_posts add column if not exists next_try timestamptz;
alter table telegram_posts add column if not exists error text;
-- The toys' photos, and whether the text sits under a picture (it is edited differently)
alter table telegram_posts add column if not exists photos jsonb;
alter table telegram_posts add column if not exists picture boolean not null default false;

-- ── CASH AND CLOSING THE BOOKS ──────────────────────────────────────────────
-- Cash never touches a bank statement, so without this the money in the drawer
-- is invisible and can go missing with nothing noticing.
create table if not exists cash_movements (
  id uuid primary key default gen_random_uuid(),
  kind text not null,              -- banked | count | adjustment
  amount numeric default 0,
  occurred_on date default current_date,
  expected numeric,                -- a count records what the books said at the time
  variance numeric,                -- counted minus expected, so a shortfall shows
  reference text,
  note text,
  created_at timestamptz default now()
);
create index if not exists cash_movements_date_idx on cash_movements(occurred_on desc);

-- Everything dated on or before locked_through is fixed. The newest row wins.
create table if not exists period_locks (
  id uuid primary key default gen_random_uuid(),
  locked_through date not null,
  note text,
  locked_by text,
  created_at timestamptz default now()
);

-- ── TASKS & CALENDAR ────────────────────────────────────────────────────────
create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  task_date date,
  priority text default 'Medium',
  notes text,
  done boolean default false,
  created_at timestamptz default now(),
  completed_at timestamptz
);
create index if not exists tasks_date_idx on tasks(task_date);
create index if not exists tasks_done_idx on tasks(done);

-- ── MESSAGE LOG ─────────────────────────────────────────────────────────────
-- Every email and SMS as it is sent, succeeded or not, so the Message Center
-- can show what went out, what failed and why, and how many SMS parts were used
-- (which is what the gateway bills).
create table if not exists message_log (
  id uuid primary key default gen_random_uuid(),
  channel text not null,             -- email | sms
  recipient text,
  recipient_name text,
  subject text,
  preview text,
  chars int default 0,
  segments int default 0,
  unicode boolean default false,
  ok boolean default false,
  error text,
  route text,                        -- resend | emailjs | messageowl
  context text,
  sent_by text,
  created_at timestamptz default now()
);
create index if not exists message_log_created_idx on message_log (created_at desc);
create index if not exists message_log_channel_idx on message_log (channel, created_at desc);

-- ── ADS & CAMPAIGNS ─────────────────────────────────────────────────────────
-- The money itself stays in expenses — that is the record of what was paid. A
-- campaign here is the story around a slice of it.
create table if not exists ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  platform text default 'Instagram',
  objective text,
  status text default 'active',      -- planned | active | ended
  start_date date not null default current_date,
  end_date date,
  spend numeric(10,2) default 0,
  expense_id uuid,
  product_id uuid,
  product_name text,
  audience text,
  notes text,
  impressions integer default 0,
  reach integer default 0,
  likes integer default 0,
  comments integer default 0,
  shares integer default 0,
  saves integer default 0,
  clicks integer default 0,
  profile_visits integer default 0,
  new_followers integer default 0,
  messages integer default 0,
  orders_count integer default 0,
  revenue numeric(10,2) default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists ad_campaigns_dates_idx on ad_campaigns (start_date desc);
create index if not exists ad_campaigns_product_idx on ad_campaigns (product_id);

-- Ad top-ups. Paying the ad account is a cost like any other, so it stays one
-- row in expenses; these columns say what it bought. The rate is MVR paid ÷ USD
-- credited; ad_rate is only for a top-up whose USD amount is not known.
alter table expenses add column if not exists ad_platform text;          -- Meta | TikTok | Other
alter table expenses add column if not exists ad_account text;
alter table expenses add column if not exists ad_payment_method text;
alter table expenses add column if not exists usd_credited numeric(12,2);
alter table expenses add column if not exists ad_rate numeric(12,4);

-- A cost paid in dollars: amount stays the MVR that left the bank; these keep
-- the dollars and the rate the bank actually charged, so the Business Sheet can
-- show what changing money to USD cost above the owner's own rate.
alter table expenses add column if not exists usd_amount numeric(12,2);
alter table expenses add column if not exists fx_rate numeric(12,4);

-- A campaign is billed in USD, month by month; its MVR cost comes from the
-- top-ups that paid for it (oldest first), worked out in the back office.
alter table ad_campaigns add column if not exists ad_account text;
alter table ad_campaigns add column if not exists promoted_post text;
alter table ad_campaigns add column if not exists promoted_url text;
alter table ad_campaigns add column if not exists goal text;              -- profile visits | messages | reach | link clicks | sales
alter table ad_campaigns add column if not exists usd_spent numeric(12,2) default 0;
alter table ad_campaigns add column if not exists rate_override numeric(12,4);
alter table ad_campaigns alter column platform set default 'Meta';
alter table ad_campaigns alter column status set default 'draft';
update ad_campaigns set status = 'running' where status = 'active';
update ad_campaigns set status = 'draft' where status = 'planned';
update ad_campaigns set platform = 'Meta' where platform in ('Instagram', 'Facebook');

create table if not exists ad_campaign_months (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references ad_campaigns(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  usd_spent numeric(12,2) not null default 0,
  impressions integer default 0,
  reach integer default 0,
  clicks integer default 0,
  profile_visits integer default 0,
  messages integer default 0,
  likes integer default 0,
  new_followers integer default 0,
  orders_count integer default 0,           -- as reported by the platform
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (campaign_id, month)
);
create index if not exists ad_campaign_months_month_idx on ad_campaign_months (month);

-- Where an order came from: 'campaign:<id>', instagram, walk_in, phone, website, other
alter table orders add column if not exists came_from text;
create index if not exists orders_came_from_idx on orders (came_from) where came_from is not null;

-- ── MONTHLY REPORT SETTINGS ─────────────────────────────────────────────────
create table if not exists report_settings (
  id integer primary key default 1,
  recipients text,
  include_financial boolean default true,
  include_restock boolean default true,
  include_sales boolean default true,
  updated_at timestamptz default now()
);

-- ============================================================================
-- PUBLIC WEBSITE / STOREFRONT
-- Anonymous visitors browse safe product fields, read reviews, validate coupon
-- codes and place an order. They can never read the customer list, other
-- people's orders, or cost prices — see server/policies.js.
-- ============================================================================

create table if not exists product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  author_id uuid,                       -- app_users id when signed in
  author_name text,
  rating int not null check (rating between 1 and 5),
  comment text,
  -- Waits for somebody to say yes. It used to default to true, so a review was
  -- published the moment a stranger wrote it and the moderation screen in the
  -- back office never had anything in it.
  approved boolean default false,
  created_at timestamptz default now()
);
create index if not exists product_reviews_product_idx on product_reviews(product_id);

create table if not exists coupons (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  discount_type text default 'percent',   -- percent | amount
  discount_value numeric(10,2) not null default 0,
  min_order numeric(10,2) default 0,
  active boolean default true,
  expires_on date,
  created_at timestamptz default now()
);

-- Editable website settings (hero text, promos, shipping fees, live toggle).
-- One row, id = 1, holding a JSON blob the back office edits and the shop reads.
create table if not exists site_settings (
  id int primary key default 1,
  data jsonb not null default '{}',
  updated_at timestamptz default now(),
  constraint site_settings_singleton check (id = 1)
);
insert into site_settings (id, data) values (1, '{}') on conflict (id) do nothing;

-- Signed-in customer profiles (saved delivery details).
create table if not exists customer_profiles (
  id uuid primary key references app_users(id) on delete cascade,
  full_name text, phone text, island text, address text, landmark text, notes text, email text,
  updated_at timestamptz default now()
);

-- Safe, public view of products. cost_price is deliberately NOT selected, so it
-- is never exposed. Includes review aggregates for "top rated" sorting and a
-- sales rank for "best sellers".
-- Staff can take an approved review off the shop without un-approving it
-- (the customer keeps their points, and it doesn't go back in the queue)
alter table product_reviews add column if not exists hidden boolean not null default false;

-- Sale rules (back office → Website → Sale rules): "15% off every toy from
-- MVR 1,500, from the 1st to the 7th". Nothing is written onto the toys. The
-- price is worked out each time it is asked for, so a sale starts and ends by
-- itself, a toy added halfway through is in it, and the toy's own price and sale
-- price are never touched. Both dates count, by the Maldives calendar.
create table if not exists sale_rules (
  id         uuid primary key default gen_random_uuid(),
  name       text not null default 'Sale',
  percent    numeric(5,2) not null check (percent > 0 and percent < 100),
  min_price  numeric(10,2) check (min_price >= 0),   -- normal price at or above; empty = any
  max_price  numeric(10,2) check (max_price >= 0),   -- normal price at or below; empty = any
  category   text,                                   -- empty = every category
  starts_on  date not null,
  ends_on    date not null,
  active     boolean not null default true,
  created_at timestamptz default now(),
  constraint sale_rules_dates check (starts_on <= ends_on),
  constraint sale_rules_prices check (min_price is null or max_price is null or min_price <= max_price)
);

-- The sale price of a toy right now: its own, or a running rule's, whichever is
-- lower. Discounts never add up; of several rules the biggest is used. The shop
-- (shop_products) and checkout (server/routes/shop.js) both ask this.
create or replace function sale_price_now(p_sell numeric, p_sale numeric, p_category text)
returns numeric language sql stable as $$
  select case
    when r.price is null then p_sale
    when p_sale > 0 and p_sale < r.price then p_sale
    else r.price end
  from (
    select round(p_sell * (1 - max(percent) / 100), 2) as price
    from sale_rules
    where active and p_sell > 0
      and (now() at time zone 'Indian/Maldives')::date between starts_on and ends_on
      and (min_price is null or p_sell >= min_price)
      and (max_price is null or p_sell <= max_price)
      and (category is null or category = p_category)
  ) r
$$;

-- When the price above goes back up: the end of the last day of the rule it came
-- from, for the shop's countdown. Empty when the toy's own sale price is used.
create or replace function sale_ends_now(p_sell numeric, p_sale numeric, p_category text)
returns timestamptz language sql stable as $$
  select (ends_on + 1)::timestamp at time zone 'Indian/Maldives'
  from sale_rules
  where active and p_sell > 0
    and (now() at time zone 'Indian/Maldives')::date between starts_on and ends_on
    and (min_price is null or p_sell >= min_price)
    and (max_price is null or p_sell <= max_price)
    and (category is null or category = p_category)
    and not coalesce(p_sale > 0 and p_sale < round(p_sell * (1 - percent / 100), 2), false)
  order by percent desc, ends_on desc limit 1
$$;

drop view if exists shop_products;
create view shop_products as
  -- stock_qty is capped at 10: enough for the shop to show "only 3 left" and
  -- limit the quantity picker, without publishing exactly how much is held.
  -- Checkout checks the real number on the server. Toys promised to orders still
  -- waiting for dispatch are taken off what is shown.
  select p.id, p.name, p.category, p.age_range, p.brand, p.sku, least(greatest(coalesce(p.stock_qty, 0) - coalesce(h.held, 0), 0), 10)::integer as stock_qty, p.sell_price,
         sale_price_now(p.sell_price, p.sale_price, p.category) as sale_price,
         sale_ends_now(p.sell_price, p.sale_price, p.category) as sale_ends_at,
         p.description, p.photo_url, p.images, p.safety_warnings, p.battery, p.materials, p.video_url,
         p.featured, p.badge, p.created_at, p.variant_group, p.variant_label,
         p.pieces, p.dimensions,
         p.tags,  -- the product's search words
         coalesce(r.avg_rating, 0) as avg_rating,
         coalesce(r.review_count, 0) as review_count,
         b.best_rank
  from products p
  left join (
    select product_id, round(avg(rating)::numeric, 2) as avg_rating, count(*) as review_count
    from product_reviews where approved and not hidden group by product_id
  ) r on r.product_id = p.id
  -- For the Best sellers page: 1 = the most units sold. Only the place in the
  -- line-up is public, never how many were sold.
  left join (
    select product_id, row_number() over (order by sum(qty) desc, max(order_date) desc) as best_rank
    from orders where product_id is not null and coalesce(status, '') <> 'cancelled'
    group by product_id
  ) b on b.product_id = p.id
  -- toys already promised to orders still waiting to be dispatched are not on offer
  left join (
    select product_id, sum(qty)::integer as held
    from orders
    where product_id is not null and status in ('review', 'created') and coalesce(stock_deducted, false) = false
    group by product_id
  ) h on h.product_id = p.id
  where coalesce(p.discontinued, false) = false;

-- starts_on: the first day a code works. min_item_price: when set, the code only
-- comes off toys priced at that or more, not off the rest of the basket.
alter table coupons add column if not exists starts_on date;
alter table coupons add column if not exists min_item_price numeric(10,2) default 0;

-- Who used which code. Each customer (by account or phone number) can use a code
-- once. A cancelled or deleted order doesn't count, and staff can give it back.
create table if not exists coupon_uses (
  id            uuid primary key default gen_random_uuid(),
  coupon_id     uuid not null references coupons(id) on delete cascade,
  invoice       text not null,
  user_id       uuid,
  phone         text,
  name          text,
  used_at       timestamptz not null default now(),
  given_back_at timestamptz
);
create index if not exists coupon_uses_coupon_idx on coupon_uses(coupon_id, phone);
create index if not exists coupon_uses_user_idx on coupon_uses(coupon_id, user_id);

-- Check a coupon without exposing the coupon list. The API calls this for
-- anonymous shoppers; the table itself stays staff-only.
create or replace function validate_coupon(p_code text, p_subtotal numeric)
returns table(valid boolean, discount_type text, discount_value numeric, message text)
language plpgsql as $$
declare c coupons;
begin
  select * into c from coupons where lower(code) = lower(trim(p_code)) limit 1;
  if not found then return query select false, null::text, 0::numeric, 'Invalid code'; return; end if;
  if not c.active then return query select false, null::text, 0::numeric, 'This code is no longer active'; return; end if;
  if c.expires_on is not null and c.expires_on < (now() at time zone 'Indian/Maldives')::date then
    return query select false, null::text, 0::numeric, 'This code has expired'; return; end if;
  if c.starts_on is not null and c.starts_on > (now() at time zone 'Indian/Maldives')::date then
    return query select false, null::text, 0::numeric, 'This code starts on ' || to_char(c.starts_on, 'FMDD FMMonth'); return; end if;
  if p_subtotal < coalesce(c.min_order, 0) then
    return query select false, null::text, 0::numeric, 'Order total is below this code''s minimum'; return; end if;
  return query select true, c.discount_type, c.discount_value, 'Applied';
end $$;

-- ============================================================================
-- UPGRADE PATH
-- Columns added after a database was first built. `add column if not exists`
-- means this whole file can be re-run against a live database to bring it up to
-- date without touching the data.
-- ============================================================================
alter table orders            add column if not exists fulfilment text default 'delivery';
alter table orders            add column if not exists stock_deducted boolean default false;
alter table orders            add column if not exists delivery_time text;
alter table supplier_products add column if not exists cost_usd numeric;
alter table supplier_products add column if not exists is_favorite boolean default false;
alter table order_analyses    add column if not exists usd_rate numeric default 15.42;
alter table order_analysis_items add column if not exists sizes text;
-- the supplier a line is ordered from, when it is not the toy's usual one (a
-- margin check sent from the Restock Planner names the supplier it chose)
alter table order_analysis_items add column if not exists supplier_id uuid;
alter table order_analysis_items add column if not exists supplier_name text;
alter table supplier_payments add column if not exists slips jsonb default '[]'::jsonb;
alter table supplier_payments add column if not exists payment_references jsonb default '[]'::jsonb;
alter table suppliers         add column if not exists is_overseas boolean default false;
alter table loans             add column if not exists lenders jsonb default '[]'::jsonb;
-- How it is paid back: monthly | once (on due_on) | open (no date agreed). A loan
-- from before this has no plan, and is monthly when it has a number of months.
alter table loans             add column if not exists repay_plan text;
alter table loans             add column if not exists due_on date;
-- rate_type 'fixed': an agreed amount on top, instead of a rate
alter table loans             add column if not exists extra_amount numeric;
-- Where the money landed: bank | cash (the drawer)
alter table loans             add column if not exists received_in text default 'bank';
-- The day it was marked settled with the lender
alter table loans             add column if not exists settled_on date;
alter table products          add column if not exists variant_group text;
alter table products          add column if not exists variant_label text;
-- Where the units are kept: [{ place, qty }]. Staff-only — shop_products leaves it out.
alter table products          add column if not exists locations jsonb default '[]'::jsonb;
-- Which order-analysis line a batch order line stands for, so an edit on either
-- page reaches the same line on the other. See src/lib/orderSync.js.
alter table purchase_orders   add column if not exists analysis_item_id uuid;

-- Columns that were added straight to the live database over the years and
-- never written down anywhere. The move off Supabase found them by comparing
-- the two databases row by row; without these six, `payment_terms` would have
-- vanished from every vendor and `slip_url` would have taken the payment slip
-- off every batch order.
alter table suppliers         add column if not exists payment_terms text;
alter table suppliers         add column if not exists currency text default 'MVR';
alter table purchase_orders   add column if not exists slip_url text;
alter table supplier_products add column if not exists product_id uuid;
alter table supplier_products add column if not exists supplier_sku text;
alter table supplier_products add column if not exists moq numeric;

-- Reviews wait for approval. Only changes what happens to new ones; anything
-- already published stays published.
alter table product_reviews alter column approved set default false;

-- The checkout has always sent a landmark with the saved delivery details and
-- there was nowhere to put it, so the whole save failed and a signed-in
-- shopper's details were never remembered.
alter table customer_profiles add column if not exists landmark text;

-- Ticked at checkout: the shopper is happy to get emails about news and offers.
alter table customers add column if not exists news_opt_in boolean default false;

-- Signing out everywhere used to leave access tokens working.
--
-- Ending a session deleted the refresh token, but identify() trusts the access
-- token on its own — so for up to an hour afterwards a stolen one still
-- answered. Changing a password because somebody else had it did not actually
-- shut them out, which is the one moment it most needed to.
--
-- Any access token issued before this moment is refused. Truncated to the
-- second because a JWT's iat is whole seconds: with a fractional value here,
-- the replacement token minted immediately after a password change would be
-- older than the mark and lock the user straight back out.
alter table app_users add column if not exists tokens_valid_from timestamptz default date_trunc('second', now());

-- Proving somebody owns the address they signed up with.
--
-- Nothing did. app_users.confirmed_at was stamped with now() at the moment of
-- creation, which records the question being asked and never answered — so
-- anybody could register anybody's email. Two things followed from that: a
-- stranger could take a customer's address before they ever used it, and the
-- shop could then be signed into with Google by whoever got there first; and
-- signup had to say "that email is already taken", which tells a stranger who
-- shops here.
--
-- Same shape as password_resets, which has worked for exactly this since the
-- move: one row per attempt, single use, and it expires.
create table if not exists email_verifications (
  token      text primary key,
  user_id    uuid not null references app_users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz default now()
);
create index if not exists email_verifications_user_idx on email_verifications(user_id);

-- Everybody who already had an account keeps it.
--
-- Accounts brought over from Supabase kept whatever confirmation state they had
-- there, and that migration wrote null where Supabase had nothing — so some
-- customers who have been signing in for months have no confirmed_at at all.
-- Requiring confirmation without this would lock them out of an account they
-- used yesterday, for a rule that did not exist when they made it.
--
-- So confirmation applies from here on. It does not reach back and undo a
-- squatted address registered under the old regime — nothing can, short of
-- asking every customer to prove themselves again — but it stops another one
-- being made, which is what it was for.
--
-- The cutoff is the moment this shipped, and re-running the file is harmless:
-- an unconfirmed account created after it is not touched.
update app_users
   set confirmed_at = coalesce(created_at, now())
 where confirmed_at is null
   and coalesce(created_at, now()) < timestamptz '2026-09-14 07:00:00+00';

-- What a line cost us, recorded when the order is placed.
--
-- Every profit figure multiplied the quantity sold by the product's cost price
-- *today*. Change a supplier's price and last year's profit changed with it; a
-- product later deleted left its orders costing nothing at all, which read as
-- pure profit. Cost is a fact about the day of the sale, so it is written down
-- on the day of the sale.
--
-- Filled by the trigger below rather than by whoever is inserting, because the
-- shop's checkout is an anonymous stranger and cost price is not theirs to set
-- — it is not even a column they are allowed to send. Rows written before this
-- existed stay null and fall back to the product's cost today, which is what
-- every calculation did for every row until now.
alter table orders add column if not exists unit_cost numeric(10,2);

create or replace function orders_record_unit_cost() returns trigger
language plpgsql as $$
begin
  if new.unit_cost is null and new.product_id is not null then
    select cost_price into new.unit_cost from products where id = new.product_id;
  end if;
  return new;
end $$;

drop trigger if exists orders_unit_cost on orders;
create trigger orders_unit_cost before insert on orders
  for each row execute function orders_record_unit_cost();

-- Moving stock without losing a movement.
--
-- Dispatching read stock_qty, subtracted, and wrote the answer back. Two people
-- dispatching the same product in the same moment both read the same number and
-- the second write erased the first, so stock drifted upward — the shop
-- believing it held toys it had already sent out. Postgres can do the whole
-- thing in one statement, where it cannot be interleaved.
--
-- Returns the new level so the caller can still warn about running low.
-- What actually tried to run.
--
-- A report saying script-src-elem was tripped by something "inline" names the
-- rule and nothing else, which is where one arrived from the back office and
-- left us reading the whole bundle to work out whether it was ours. Browsers
-- send the first characters of the offending script, and the file and line it
-- came from, for exactly this — the fields were being read off the report and
-- thrown away.
--
-- The sample is short by design: browsers cap it at around forty characters,
-- deliberately, so a page cannot leak its secrets through its own violation
-- reports. Enough to recognise, not enough to steal.
alter table security_reports add column if not exists sample text;
alter table security_reports add column if not exists source_file text;
alter table security_reports add column if not exists line_number integer;

-- "Kept at" (products.locations: [{place, qty}]) follows the stock. Stock
-- going out comes off the named shelf first when there is one; and however it
-- went out, the shelves never claim more than the stock holds — the excess
-- comes off the last-listed places first. Stock coming back goes onto the named
-- shelf (when one is named), so an undone giveaway returns to where it was.
create or replace function trim_locations(p_locs jsonb, p_stock integer)
returns jsonb language plpgsql immutable as $$
declare
  v_out jsonb := '[]'::jsonb; r jsonb; v_q integer; v_take integer; v_need integer;
begin
  if p_locs is null or jsonb_typeof(p_locs) <> 'array' then return coalesce(p_locs, '[]'::jsonb); end if;
  select coalesce(sum(coalesce(nullif(regexp_replace(e->>'qty', '\D', '', 'g'), '')::int, 0)), 0) - greatest(coalesce(p_stock, 0), 0)
    into v_need from jsonb_array_elements(p_locs) e;
  if v_need <= 0 then return p_locs; end if;
  for r in select e from jsonb_array_elements(p_locs) with ordinality as t(e, n) order by n desc loop
    v_q := coalesce(nullif(regexp_replace(r->>'qty', '\D', '', 'g'), '')::int, 0);
    v_take := least(v_q, v_need); v_need := v_need - v_take;
    v_out := jsonb_build_array(jsonb_set(r, '{qty}', to_jsonb(v_q - v_take))) || v_out;
  end loop;
  return v_out;
end $$;

-- The old two-argument version goes, or a call with two arguments could mean either
drop function if exists adjust_stock(uuid, integer);
create or replace function adjust_stock(p_product_id uuid, p_delta integer, p_place text default null)
returns table(stock_qty integer, name text, low_stock_threshold integer)
language plpgsql as $$
declare
  v_stock integer; v_locs jsonb; v_out jsonb := '[]'::jsonb; r jsonb; v_q integer; v_left integer; v_hit boolean := false;
begin
  update products set stock_qty = coalesce(products.stock_qty, 0) + p_delta
   where id = p_product_id
   returning products.stock_qty, coalesce(products.locations, '[]'::jsonb) into v_stock, v_locs;
  if not found then return; end if;

  if jsonb_typeof(v_locs) = 'array' and nullif(btrim(p_place), '') is not null and p_delta <> 0 then
    v_left := abs(p_delta);
    for r in select e from jsonb_array_elements(v_locs) e loop
      v_q := coalesce(nullif(regexp_replace(r->>'qty', '\D', '', 'g'), '')::int, 0);
      if not v_hit and lower(btrim(r->>'place')) = lower(btrim(p_place)) then
        v_hit := true;
        if p_delta < 0 then v_q := v_q - least(v_q, v_left); else v_q := v_q + v_left; end if;
        r := jsonb_set(r, '{qty}', to_jsonb(v_q));
      end if;
      v_out := v_out || jsonb_build_array(r);
    end loop;
    if not v_hit and p_delta > 0 then
      v_out := v_out || jsonb_build_array(jsonb_build_object('place', btrim(p_place), 'qty', p_delta));
    end if;
    v_locs := v_out;
  end if;
  if p_delta < 0 then v_locs := trim_locations(v_locs, v_stock); end if;
  if v_locs is distinct from (select coalesce(p.locations, '[]'::jsonb) from products p where p.id = p_product_id) then
    update products set locations = v_locs where id = p_product_id;
  end if;

  return query select p.stock_qty, p.name, p.low_stock_threshold from products p where p.id = p_product_id;
end $$;

-- Once, and harmless to repeat: shelves that list more than the stock holds
-- (stock that left before the shelves followed it) are brought down to it.
update products set locations = trim_locations(locations, stock_qty)
 where jsonb_typeof(locations) = 'array' and jsonb_array_length(locations) > 0
   and locations is distinct from trim_locations(locations, stock_qty);

-- A giveaway or sample remembers what left the shelf, so deleting it can put it back
alter table expenses add column if not exists product_id uuid;
alter table expenses add column if not exists qty integer;
alter table expenses add column if not exists stock_place text;

-- Product names, tidied once: four misspellings that reached the labels, and
-- names saved with a stray space or line break at either end (or a line break
-- in the middle). Matched as whole words, case ignored; re-running the file
-- changes nothing once they are fixed. Orders keep the name they were sold
-- under — only the products and the supplier catalog are corrected.
update products set name = btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         name, '\s*[\r\n]+\s*', ' ', 'g'),
         '\mporche\M', 'Porsche', 'gi'),
         '\mpangale\M', 'Panigale', 'gi'),
         '\mrb20\M', 'RB20', 'gi'),
         '\moracle\s+red\s*bull\s+racing\M', 'Oracle Red Bull Racing', 'gi'), E' \t\r\n')
 where name ~* '\m(porche|pangale|rb20|oracle\s+red\s*bull\s+racing)\M|[\r\n]|^\s|\s$'
   and name is distinct from btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         name, '\s*[\r\n]+\s*', ' ', 'g'),
         '\mporche\M', 'Porsche', 'gi'),
         '\mpangale\M', 'Panigale', 'gi'),
         '\mrb20\M', 'RB20', 'gi'),
         '\moracle\s+red\s*bull\s+racing\M', 'Oracle Red Bull Racing', 'gi'), E' \t\r\n');
update supplier_products set product_name = btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         product_name, '\s*[\r\n]+\s*', ' ', 'g'),
         '\mporche\M', 'Porsche', 'gi'),
         '\mpangale\M', 'Panigale', 'gi'),
         '\mrb20\M', 'RB20', 'gi'),
         '\moracle\s+red\s*bull\s+racing\M', 'Oracle Red Bull Racing', 'gi'), E' \t\r\n')
 where product_name ~* '\m(porche|pangale|rb20|oracle\s+red\s*bull\s+racing)\M|[\r\n]|^\s|\s$'
   and product_name is distinct from btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         product_name, '\s*[\r\n]+\s*', ' ', 'g'),
         '\mporche\M', 'Porsche', 'gi'),
         '\mpangale\M', 'Panigale', 'gi'),
         '\mrb20\M', 'RB20', 'gi'),
         '\moracle\s+red\s*bull\s+racing\M', 'Oracle Red Bull Racing', 'gi'), E' \t\r\n');

-- ── Bank-transfer slip review ────────────────────────────────────────────────
-- slip_status on a website order: review (staff to check) | resend (asked the
-- shopper for a new slip) | ok (payment confirmed). Null for everything else.
alter table orders add column if not exists slip_status text;
-- One row per "please send a new slip" link. The token is the only key the
-- shopper holds; the table is not exposed through the data API at all.
create table if not exists slip_requests (
  token text primary key,
  invoice_number text not null,
  reason text,
  created_at timestamptz default now(),
  used_at timestamptz
);
create index if not exists slip_requests_invoice_idx on slip_requests (invoice_number);

-- A supplier catalog product can have several photos, like a shop product.
-- image_url stays the main (first) one, so everything that reads it still works.
alter table supplier_products add column if not exists images jsonb;

-- ── One product, the same everywhere ─────────────────────────────────────────
-- A product's details are copied onto the rows that mention it: order lines,
-- batch orders, order analyses and the supplier catalog. Edited in one place,
-- they used to stay stale in all the others. These triggers carry each change
-- across, field by field — only what was actually edited moves, so a detail
-- somebody set on purpose in one place is never overwritten by an unrelated edit.
-- Prices are not carried between inventory and the catalog: what the supplier
-- charges and what the shop paid all-in are different numbers. Converted order
-- analyses are history and keep what they were ordered as.
--
-- The catalog and inventory are linked by supplier_products.product_id, or —
-- for rows linked before that was kept — by the same name. The first sync
-- records the link so a later rename still finds its way.

create or replace function sync_product_everywhere() returns trigger
language plpgsql as $$
begin
  if new.name is distinct from old.name then
    update orders set product_name = new.name
     where product_id = new.id and product_name is distinct from new.name;
  end if;

  update purchase_orders po set
    product_name = case when new.name is distinct from old.name then new.name else po.product_name end,
    image_url    = case when new.photo_url is distinct from old.photo_url and new.photo_url is not null then new.photo_url else po.image_url end,
    product_id   = new.id
   where (po.product_id = new.id
          or (po.product_id is null and coalesce(po.cost_type, '') <> 'extra'
              and lower(btrim(po.product_name)) = lower(btrim(old.name))))
     and (new.name is distinct from old.name or new.photo_url is distinct from old.photo_url);

  update order_analysis_items i set
    product_name = case when new.name      is distinct from old.name      then new.name      else i.product_name end,
    sku          = case when new.sku       is distinct from old.sku       then new.sku       else i.sku end,
    category     = case when new.category  is distinct from old.category  then new.category  else i.category end,
    brand        = case when new.brand     is distinct from old.brand     then new.brand     else i.brand end,
    sizes        = case when new.sizes     is distinct from old.sizes     then new.sizes     else i.sizes end,
    image_url    = case when new.photo_url is distinct from old.photo_url then new.photo_url else i.image_url end,
    sell_price   = case when new.sell_price is distinct from old.sell_price then new.sell_price else i.sell_price end
    from order_analyses a
   where i.analysis_id = a.id and coalesce(a.status, 'draft') <> 'converted' and i.product_id = new.id;

  -- Back to the catalog — unless this change came from the catalog itself.
  if pg_trigger_depth() = 1 then
    update supplier_products s set
      product_name = case when new.name        is distinct from old.name        then new.name        else s.product_name end,
      category     = case when new.category    is distinct from old.category    then new.category    else s.category end,
      brand        = case when new.brand       is distinct from old.brand       then new.brand       else s.brand end,
      age_range    = case when new.age_range   is distinct from old.age_range   then new.age_range   else s.age_range end,
      pieces       = case when new.pieces      is distinct from old.pieces      then new.pieces      else s.pieces end,
      sizes        = case when new.sizes       is distinct from old.sizes       then new.sizes       else s.sizes end,
      weight       = case when new.weight      is distinct from old.weight      then new.weight      else s.weight end,
      dimensions   = case when new.dimensions  is distinct from old.dimensions  then new.dimensions  else s.dimensions end,
      description  = case when new.description is distinct from old.description then new.description else s.description end,
      tags         = case when new.tags        is distinct from old.tags        then new.tags        else s.tags end,
      image_url    = case when new.photo_url   is distinct from old.photo_url   then new.photo_url   else s.image_url end,
      images       = case when new.images      is distinct from old.images      then new.images      else s.images end,
      product_id   = new.id
     where s.product_id = new.id
        or (s.product_id is null and lower(btrim(s.product_name)) = lower(btrim(old.name)));
  end if;
  return new;
end $$;

drop trigger if exists products_sync_everywhere on products;
create trigger products_sync_everywhere after update on products
  for each row when (
    new.name is distinct from old.name or new.photo_url is distinct from old.photo_url
    or new.images is distinct from old.images or new.sku is distinct from old.sku
    or new.category is distinct from old.category or new.brand is distinct from old.brand
    or new.age_range is distinct from old.age_range or new.pieces is distinct from old.pieces
    or new.sizes is distinct from old.sizes or new.weight is distinct from old.weight
    or new.dimensions is distinct from old.dimensions or new.description is distinct from old.description
    or new.tags is distinct from old.tags or new.sell_price is distinct from old.sell_price)
  execute function sync_product_everywhere();

create or replace function sync_catalog_everywhere() returns trigger
language plpgsql as $$
declare pid uuid;
begin
  -- Draft analyses built from this catalog line.
  update order_analysis_items i set
    product_name = case when new.product_name is distinct from old.product_name then new.product_name else i.product_name end,
    sku          = case when new.sku          is distinct from old.sku          then new.sku          else i.sku end,
    category     = case when new.category     is distinct from old.category     then new.category     else i.category end,
    brand        = case when new.brand        is distinct from old.brand        then new.brand        else i.brand end,
    sizes        = case when new.sizes        is distinct from old.sizes        then new.sizes        else i.sizes end,
    image_url    = case when new.image_url    is distinct from old.image_url    then new.image_url    else i.image_url end
    from order_analyses a
   where i.analysis_id = a.id and coalesce(a.status, 'draft') <> 'converted' and i.supplier_product_id = new.id;

  -- The inventory product it became. Its own trigger then carries the change
  -- on to orders, batch orders and analyses (but not back here).
  if pg_trigger_depth() = 1 then
    pid := new.product_id;
    if pid is null then
      select id into pid from products where lower(btrim(name)) = lower(btrim(old.product_name)) limit 1;
    end if;
    if pid is not null then
      update products p set
        name        = case when new.product_name is distinct from old.product_name and coalesce(btrim(new.product_name), '') <> '' then new.product_name else p.name end,
        category    = case when new.category    is distinct from old.category and new.category is not null then new.category else p.category end,
        brand       = case when new.brand       is distinct from old.brand       then new.brand       else p.brand end,
        age_range   = case when new.age_range   is distinct from old.age_range   then new.age_range   else p.age_range end,
        pieces      = case when new.pieces      is distinct from old.pieces      then new.pieces      else p.pieces end,
        sizes       = case when new.sizes       is distinct from old.sizes       then new.sizes       else p.sizes end,
        weight      = case when new.weight      is distinct from old.weight      then new.weight      else p.weight end,
        dimensions  = case when new.dimensions  is distinct from old.dimensions  then new.dimensions  else p.dimensions end,
        description = case when new.description is distinct from old.description then new.description else p.description end,
        tags        = case when new.tags        is distinct from old.tags        then new.tags        else p.tags end,
        photo_url   = case when new.image_url   is distinct from old.image_url   then new.image_url   else p.photo_url end,
        images      = case when new.images      is distinct from old.images      then new.images      else p.images end,
        updated_at  = now()
       where p.id = pid;
      if new.product_id is null then
        update supplier_products set product_id = pid where id = new.id;
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists supplier_products_sync_everywhere on supplier_products;
create trigger supplier_products_sync_everywhere after update on supplier_products
  for each row when (
    new.product_name is distinct from old.product_name or new.image_url is distinct from old.image_url
    or new.images is distinct from old.images or new.sku is distinct from old.sku
    or new.category is distinct from old.category or new.brand is distinct from old.brand
    or new.age_range is distinct from old.age_range or new.pieces is distinct from old.pieces
    or new.sizes is distinct from old.sizes or new.weight is distinct from old.weight
    or new.dimensions is distinct from old.dimensions or new.description is distinct from old.description
    or new.tags is distinct from old.tags)
  execute function sync_catalog_everywhere();

-- ── WEBSITE TRAFFIC ─────────────────────────────────────────────────────────
-- What visitors do on the shop: pages opened, toys looked at, carts, searches,
-- checkouts, and how long pages took to load. Written by the server in
-- routes/visits.js from small notes the shop sends as people browse; read by
-- the back office's Website Traffic page.
--
-- Nobody is named here. `visitor` is a random id the shop makes up and keeps in
-- the browser, `session` another that lasts until 30 minutes of quiet. No IP
-- address is stored.
create table if not exists site_events (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  visitor    text not null,
  session    text not null,
  type       text not null,      -- view | product | add | checkout | purchase | search | wish | perf | alive | staff
  path       text,
  product_id uuid,
  source     text,               -- where the visit came from: Instagram, Google, Direct …
  device     text,               -- phone | tablet | computer
  term       text,               -- a search, or an invoice number for a purchase
  num        numeric,            -- search results, order total, or load time in ms
  meta       jsonb
);
create index if not exists site_events_at_idx on site_events(at desc);
create index if not exists site_events_type_at_idx on site_events(type, at desc);
create index if not exists site_events_product_idx on site_events(product_id) where product_id is not null;

-- One row per shopper's cart, kept up to date as they add and remove toys. A
-- cart with toys in it that went quiet without an order is an abandoned cart.
create table if not exists site_carts (
  token      text primary key,
  visitor    text,
  user_id    uuid references app_users(id) on delete set null,
  items      jsonb not null default '[]'::jsonb,   -- [{ id, name, qty, price }]
  value      numeric not null default 0,
  reached_checkout boolean not null default false,
  ordered    boolean not null default false,
  invoice    text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists site_carts_updated_idx on site_carts(updated_at desc);

-- Things that broke on the shop in a visitor's browser: a page that crashed,
-- a script error, an order that could not be placed. One row per distinct
-- problem; repeats bump the count. New ones are emailed to the report
-- recipients (report_settings) and flagged in the back office.
create table if not exists site_errors (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null,        -- crash | script | checkout
  message    text not null,
  page       text,
  detail     text,                 -- first lines of the stack, for whoever fixes it
  device     text,
  hits       integer not null default 1,
  first_seen timestamptz default now(),
  last_seen  timestamptz default now(),
  acknowledged boolean not null default false,
  acknowledged_at timestamptz
);
create unique index if not exists site_errors_key_idx on site_errors(kind, message);
create index if not exists site_errors_last_idx on site_errors(last_seen desc);

-- Which shop account a visit belongs to, when the shopper is signed in. Lets
-- the Website Traffic page say who is browsing and whose cart it is.
alter table site_events add column if not exists user_id uuid references app_users(id) on delete set null;
create index if not exists site_events_visitor_idx on site_events(visitor, at desc);

-- Links opened from Instagram are often tagged just "ig". Visits noted before the
-- server knew that were saved as "Ig"; they count as Instagram too.
update site_events set source = 'Instagram' where lower(source) = 'ig';

-- ============================================================================
-- JOY CLUB — the loyalty programme
-- ============================================================================
-- The rules (earn rate, voucher size, tiers, bonus points) live in
-- site_settings.data.loyalty so the back office can change them. The programme
-- is off until that says enabled = true; staff can try it before then.
--
-- A member is a mobile number. Points are never stored as a running total:
-- every movement is a row in loyalty_ledger, and a balance is the sum of its
-- rows, so any number on screen can be traced back to what caused it.

create table if not exists loyalty_members (
  id             uuid primary key default gen_random_uuid(),
  phone          text unique not null,            -- 7 digits, the member's id
  user_id        uuid unique references app_users(id) on delete set null,  -- their shop login, if any
  name           text,
  tier           text not null default 'smile',
  tier_since     timestamptz default now(),
  tier_review_at timestamptz,                     -- no longer used
  birthday_month int check (birthday_month between 1 and 12),
  opt_in         boolean not null default false,  -- WhatsApp / email updates
  referral_code  text unique not null,
  referred_by    uuid references loyalty_members(id) on delete set null,
  joined_at      timestamptz not null default now(),
  joined_via     text default 'shop',             -- shop | staff
  note           text,
  closed         boolean not null default false
);

create table if not exists loyalty_ledger (
  id          bigserial primary key,
  member_id   uuid not null references loyalty_members(id) on delete cascade,
  kind        text not null,       -- order | action | reversal | voucher | adjustment
  action      text,                -- join | profile | optin | review | showcase | referral
  base_points int not null default 0,   -- before the tier multiplier; counts toward tiers
  points      int not null,             -- what moved on the balance
  status      text not null default 'active',   -- pending | active | void
  invoice     text,
  ref         text,                -- what caused it, so nothing is credited twice
  available_at timestamptz,        -- pending points turn active then
  expires_at  timestamptz,         -- no longer used: points never expire
  note        text,
  created_by  uuid references app_users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists loyalty_ledger_ref_idx on loyalty_ledger(member_id, ref) where ref is not null;
create index if not exists loyalty_ledger_member_idx on loyalty_ledger(member_id, created_at desc);
create index if not exists loyalty_ledger_invoice_idx on loyalty_ledger(invoice) where invoice is not null;

-- Points and tiers are for life: nothing runs out, and no tier is reviewed.
update loyalty_ledger set expires_at = null where expires_at is not null;
update loyalty_members set tier_review_at = null where tier_review_at is not null;

create table if not exists loyalty_vouchers (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid not null references loyalty_members(id) on delete cascade,
  code       text unique not null,
  kind       text not null default 'amount',   -- amount (MVR) | percent
  value      numeric(10,2) not null,
  source     text not null,                    -- points | tier | birthday | manual
  ref        text,
  status     text not null default 'active',   -- active | reserved | used | expired | void
  issued_at  timestamptz not null default now(),
  expires_at timestamptz not null,
  invoice    text,                             -- the order it is on
  used_at    timestamptz,
  note       text
);
create unique index if not exists loyalty_vouchers_ref_idx on loyalty_vouchers(member_id, ref) where ref is not null;
create index if not exists loyalty_vouchers_member_idx on loyalty_vouchers(member_id, status);

-- Build Showcase: a photo of a finished build, approved by staff before it earns
create table if not exists loyalty_submissions (
  id          uuid primary key default gen_random_uuid(),
  member_id   uuid not null references loyalty_members(id) on delete cascade,
  kind        text not null default 'showcase',
  photo_url   text not null,
  caption     text,
  may_use     boolean not null default false,  -- the member allows it in our posts and ads
  status      text not null default 'pending', -- pending | approved | rejected
  reviewed_by uuid references app_users(id) on delete set null,
  reviewed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists loyalty_submissions_status_idx on loyalty_submissions(status, created_at);

-- A shopper's saved delivery addresses, offered at checkout
create table if not exists customer_addresses (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references app_users(id) on delete cascade,
  label      text,                 -- Home, Office, Grandma's…
  island     text,
  address    text not null,
  landmark   text,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists customer_addresses_user_idx on customer_addresses(user_id);

-- One-time codes for signing in with a phone number
create table if not exists phone_codes (
  phone      text primary key,
  code_hash  text not null,
  tries      int not null default 0,
  expires_at timestamptz not null,
  sent_at    timestamptz not null default now()
);

-- Accounts made by signing in with a phone number (an SMS code) carry it here
alter table app_users add column if not exists phone text;
create unique index if not exists app_users_phone_idx on app_users(phone) where phone is not null;

-- My details on the shop's account page: date of birth and the news & offers
-- tick, kept on the shopper's profile and mirrored to the back-office customer
alter table customer_profiles add column if not exists dob date;
alter table customer_profiles add column if not exists news_opt_in boolean;
alter table customers add column if not exists dob date;
-- Ticked on the Customers page for one of us. Only a label: it gives no access.
alter table customers add column if not exists admin_label boolean not null default false;
alter table customer_profiles add column if not exists region text default 'Maldives';

-- Saved addresses can be on an island outside the Malé area, reached by boat:
-- kind 'island' keeps the island and home address plus the boat to send it on
alter table customer_addresses add column if not exists kind text not null default 'male';
alter table customer_addresses add column if not exists boat_name text;
alter table customer_addresses add column if not exists boat_phone text;
alter table customer_addresses add column if not exists boat_spot text;
-- Villimalé is reached by boat like every other island, no longer to the door
update customer_addresses set kind = 'island' where kind = 'male' and island = 'Villimalé';
-- ...and a Delivery Policy saved from the back office says so too
update site_settings
   set data = jsonb_set(data, '{policies,delivery}', to_jsonb(replace(replace(data #>> '{policies,delivery}',
         'Malé, Hulhumalé and Villimalé, to your door', 'Malé and Hulhumalé, to your door'),
         'Boats: we deliver to your boat', 'Boats: for Villimalé and all other islands, we deliver to your boat')))
 where data #>> '{policies,delivery}' like '%Malé, Hulhumalé and Villimalé, to your door%';

-- Birthday vouchers are good for the day itself, 00:00–23:59 where the member
-- lives (the Maldives unless they say otherwise), so the club needs the day too
alter table loyalty_members add column if not exists birthday_day int check (birthday_day between 1 and 31);
alter table loyalty_members add column if not exists region text not null default 'Maldives';

-- One-time data changes, done once and never again. Each is recorded here by
-- name. (They were first marked inside site_settings.data, which a settings
-- save can rewrite; those marks are copied in so nothing runs twice.)
create table if not exists schema_once (
  name    text primary key,
  done_at timestamptz not null default now()
);
insert into schema_once (name)
select k from site_settings s, jsonb_object_keys(s.data) k
 where s.id = 1 and k in ('loyalty_rates_2026_12', 'review_photo_2026_12', 'thanks_seeded_2026_12', 'thanks_reseed_2026_12')
on conflict do nothing;

-- Joy Club rates, Dec 2026: 1 point per MVR 15 (was 10), 50 points for a
-- referral (was 100), and the birthday discount is for the day, not the month.
-- Applied once to saved rules; later back-office edits stand.
update site_settings set data = jsonb_set(
    case when data ? 'loyalty' then replace(jsonb_set(jsonb_set(data, '{loyalty,earn_per_mvr}', '15'),
         '{loyalty,actions}', coalesce(data->'loyalty'->'actions', '{}'::jsonb) || '{"referral":50}')::text,
         'in your birthday month', 'on your birthday')::jsonb else data end,
    '{loyalty_rates_2026_12}', 'true')
  where id = 1 and not (data ? 'loyalty_rates_2026_12')
    and not exists (select 1 from schema_once where name = 'loyalty_rates_2026_12');
insert into schema_once (name) values ('loyalty_rates_2026_12') on conflict do nothing;

-- Joy Club, later in Dec 2026: 1 point per MVR 10, and points for life
update site_settings set data = jsonb_set(data, '{loyalty,earn_per_mvr}', '10') #- '{loyalty,expiry_months}'
  where id = 1 and data ? 'loyalty'
    and not exists (select 1 from schema_once where name = 'loyalty_lifetime_2026_12');
insert into schema_once (name) values ('loyalty_lifetime_2026_12') on conflict do nothing;

-- Sign-up confirmation by a 6-digit code from the email, typed into the shop.
-- One live code per account (a new email replaces it), stored hashed, good for
-- 30 minutes and five tries. The link in the same email still works too.
create table if not exists email_codes (
  user_id    uuid primary key references app_users(id) on delete cascade,
  code_hash  text not null,
  expires_at timestamptz not null,
  attempts   int not null default 0,
  created_at timestamptz default now()
);

-- One customer, one set of details. A shopper's own My details
-- (customer_profiles), their back-office Customers record and their Joy Club
-- membership are kept in step, whichever side changes:
--   • a staff edit in Customers reaches the shopper's My details and the club's
--     offers switch;
--   • the club's offers switch (shop or Joy Club page) reaches both.
-- Each only writes what actually differs, so one change never bounces back.
create or replace function sync_customer_to_profile() returns trigger language plpgsql as $$
begin
  update customer_profiles set
      full_name   = new.name,
      phone       = new.phone,
      email       = coalesce(new.email, email),
      dob         = new.dob,
      news_opt_in = new.news_opt_in,
      updated_at  = now()
    where id = new.id
      and (full_name, phone, email, dob, news_opt_in) is distinct from (new.name, new.phone, coalesce(new.email, email), new.dob, new.news_opt_in);
  -- a date of birth fills an empty club birthday; one already set stays (it is
  -- set once, so it cannot be moved for another discount)
  if new.dob is not null and new.dob is distinct from old.dob then
    update loyalty_members set birthday_month = extract(month from new.dob)::int, birthday_day = extract(day from new.dob)::int
      where user_id = new.id and birthday_day is null
        and (birthday_month is null or birthday_month = extract(month from new.dob)::int);
  end if;
  if new.news_opt_in is distinct from old.news_opt_in then
    update loyalty_members set opt_in = coalesce(new.news_opt_in, false)
      where user_id = new.id and opt_in is distinct from coalesce(new.news_opt_in, false);
  end if;
  return new;
end $$;
drop trigger if exists customers_sync_profile on customers;
create trigger customers_sync_profile after update on customers
  for each row execute function sync_customer_to_profile();

create or replace function sync_member_opt_in() returns trigger language plpgsql as $$
begin
  if new.user_id is not null and new.opt_in is distinct from old.opt_in then
    update customers set news_opt_in = new.opt_in where id = new.user_id and news_opt_in is distinct from new.opt_in;
    update customer_profiles set news_opt_in = new.opt_in where id = new.user_id and news_opt_in is distinct from new.opt_in;
  end if;
  return new;
end $$;
drop trigger if exists loyalty_members_sync_opt_in on loyalty_members;
create trigger loyalty_members_sync_opt_in after update of opt_in on loyalty_members
  for each row execute function sync_member_opt_in();

-- Review & photo: written from a paid, delivered order, one per toy per shopper,
-- with a photo of the build. Worth 25 points once published; the separate
-- Build Showcase photo is folded into it.
alter table product_reviews add column if not exists photo_url text;
alter table product_reviews add column if not exists may_use boolean not null default false;
alter table product_reviews add column if not exists order_id uuid references orders(id) on delete set null;
create unique index if not exists product_reviews_one_per_toy on product_reviews(author_id, product_id) where order_id is not null;
update site_settings
   set data = jsonb_set(case when data->'loyalty' ? 'actions'
                             then jsonb_set(jsonb_set(data, '{loyalty,actions,review}', '25'), '{loyalty,actions,showcase}', '0')
                             else data end,
                        '{review_photo_2026_12}', 'true')
 where id = 1 and not (data ? 'review_photo_2026_12')
   and not exists (select 1 from schema_once where name = 'review_photo_2026_12');
insert into schema_once (name) values ('review_photo_2026_12') on conflict do nothing;

-- Thank-you emails, once an order is paid and delivered (server/jobs/thankYou.js).
-- Orders already finished when this arrived are marked thanked, so nobody gets
-- an email about something delivered months ago.
create table if not exists order_thanks (
  invoice_number text primary key,
  sent_at        timestamptz not null default now()
);
insert into order_thanks (invoice_number)
select invoice_number from orders
 where invoice_number is not null
   and not exists (select 1 from schema_once where name = 'thanks_seeded_2026_12')
 group by invoice_number
having bool_and(status in ('delivered', 'cancelled')) and bool_or(status = 'delivered')
on conflict do nothing;
insert into schema_once (name) values ('thanks_seeded_2026_12') on conflict do nothing;
-- A thank-you, once sent, is never let go again: each order is thanked once,
-- the first time it is both paid and delivered. (A one-time release of the
-- orders finished just before launch ran in Dec 2026 and is done.)

-- ── 2026 META CAMPAIGNS, LOADED ONCE ───────────────────────────────────────
-- The owner's 2026 campaigns from Ads Manager, loaded so Ads & Campaigns starts
-- with them. Same shape as the template upload: a campaign that crossed a month
-- is one campaign with a row per month, started on the 1st of its first month
-- (Ads Manager gave no start dates). A campaign already there with the same
-- name + platform + start date is left alone, so this never doubles anything,
-- and it runs once only.
do $$
declare
  c jsonb; m jsonb; cid uuid;
begin
  if exists (select 1 from schema_once where name = 'ads_2026_campaigns') then return; end if;
  for c in select * from jsonb_array_elements($j$[
    {"n":"Ferrari SF-24 1361 pcs","p":"Ferrari SF-24 1361 pcs","g":"profile visits","s":"2026-06-01","e":"2026-07-04","st":"ended","m":[
      ["2026-06",3.52,5215,3601,237,240,0],["2026-07",11.43,15888,9500,463,497,0]]},
    {"n":"Pretty pink flower bouquet 749 pcs","p":"Pretty pink flower bouquet 749 pcs","g":"profile visits","s":"2026-07-01","e":"2026-07-06","st":"ended","m":[["2026-07",5.88,7985,5542,292,316,0]]},
    {"n":"Oracle Red Bull Racing RB20","p":"Oracle Red Bull Racing RB20","g":"profile visits","s":"2026-07-01","e":"2026-07-13","st":"ended","m":[["2026-07",11.91,17045,9267,442,426,0]]},
    {"n":"Predict the score, win a Ferrari (World Cup)","p":"Predict the score, win a Ferrari (World Cup)","g":"profile visits","s":"2026-07-01","e":"2026-07-19","st":"ended","m":[["2026-07",11.91,17162,10066,516,626,0]]},
    {"n":"Polaroid OneStep SX-70 camera","p":"Polaroid OneStep SX-70 camera","g":"profile visits","s":"2026-07-01","e":"2026-07-30","st":"ended","m":[["2026-07",14.32,28797,15789,729,737,0]]},
    {"n":"Mercedes-AMG F1 W14, messages","p":"Mercedes-AMG F1 W14","g":"messages","s":"2026-07-01","e":"2026-08-03","st":"ended","m":[
      ["2026-07",1.24,2016,1543,34,0,2],["2026-08",7.63,10269,6134,93,0,4]]},
    {"n":"Pretty pink flower bouquet 749 pcs","p":"Pretty pink flower bouquet 749 pcs","g":"profile visits","s":"2026-08-01","e":"2026-08-05","st":"ended","m":[["2026-08",11.19,19805,10802,558,577,0]]},
    {"n":"Oracle Red Bull Racing RB20","p":"Oracle Red Bull Racing RB20","g":"profile visits","s":"2026-08-01","e":"2026-08-11","st":"ended","m":[["2026-08",11.94,22732,12645,547,565,0]]},
    {"n":"2 Fast 2 Furious Nissan Skyline","p":"2 Fast 2 Furious Nissan Skyline","g":"profile visits","s":"2026-08-01","e":"2026-08-27","st":"ended","m":[["2026-08",16.00,27147,13976,815,809,0]]},
    {"n":"Reach campaign (\"first campaign\")","p":null,"g":"reach","s":"2026-08-01","e":"2026-09-30","st":"ended","m":[["2026-08",2.54,36269,28706,34,0,0]]},
    {"n":"Oracle Red Bull Racing RB20","p":"Oracle Red Bull Racing RB20","g":"profile visits","s":"2026-09-01","e":"2026-09-05","st":"ended","m":[["2026-09",15.97,28559,15854,644,616,0]]},
    {"n":"Mercedes-AMG F1 W14","p":"Mercedes-AMG F1 W14","g":"profile visits","s":"2026-09-01","e":"2026-09-15","st":"ended","m":[["2026-09",11.88,33783,17258,476,475,0]]},
    {"n":"Ducati Panigale V4 R 646 pcs","p":"Ducati Panigale V4 R 646 pcs","g":"profile visits","s":"2026-12-01","e":"2026-12-11","st":"ended","m":[["2026-12",11.99,24573,14253,584,567,0]]},
    {"n":"Pink Rose 789 pcs","p":"Pink Rose 789 pcs","g":"profile visits","s":"2026-12-01","e":"2026-12-15","st":"ended","m":[["2026-12",11.88,24791,13458,895,869,0]]},
    {"n":"Tulip Bouquet 576 pcs","p":"Tulip Bouquet 576 pcs","g":"profile visits","s":"2026-12-01","e":null,"st":"running","m":[["2026-12",1.83,4259,3477,110,103,0]]}
  ]$j$::jsonb) loop
    if exists (select 1 from ad_campaigns where lower(name) = lower(c->>'n') and platform = 'Meta' and start_date = (c->>'s')::date) then continue; end if;
    insert into ad_campaigns (name, platform, ad_account, promoted_post, goal, start_date, end_date, status, usd_spent, spend)
    values (c->>'n', 'Meta', 'Current account', c->>'p', c->>'g', (c->>'s')::date, (c->>'e')::date, c->>'st', 0, 0)
    returning id into cid;
    for m in select * from jsonb_array_elements(c->'m') loop
      insert into ad_campaign_months (campaign_id, month, usd_spent, impressions, reach, clicks, profile_visits, messages)
      values (cid, m->>0, (m->>1)::numeric, (m->>2)::int, (m->>3)::int, (m->>4)::int, (m->>5)::int, (m->>6)::int)
      on conflict (campaign_id, month) do nothing;
    end loop;
    update ad_campaigns set usd_spent = (select coalesce(sum(usd_spent), 0) from ad_campaign_months where campaign_id = cid) where id = cid;
    insert into audit_log (user_email, action, entity, entity_label, details)
    values ('system (deploy)', 'create', 'ad_campaign', c->>'n', jsonb_build_object('via', '2026 Ads Manager data', 'start_date', c->>'s', 'months', c->'m'));
  end loop;
  insert into schema_once (name) values ('ads_2026_campaigns') on conflict do nothing;
end $$;

-- ── SAVED FINANCIAL SNAPSHOTS ──────────────────────────────────────────────
-- A month-by-month table frozen as it stood on a day, kept so it can be looked
-- at later even after the records it came from change. rows is a list of
-- {month, orders, revenue, cos, other, ad, loan, personal, total_exp, profit}.
create table if not exists financial_snapshots (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  as_of       date not null default current_date,
  note        text,
  rows        jsonb not null default '[]'::jsonb,
  created_by  text,
  created_at  timestamptz not null default now()
);
create index if not exists financial_snapshots_as_of_idx on financial_snapshots (as_of desc);

-- The owner's own 2026 sheet (to 16 Dec), saved once as the first snapshot.
do $$
begin
  if exists (select 1 from schema_once where name = 'fin_snapshot_2026_12_16') then return; end if;
  insert into financial_snapshots (title, as_of, note, rows, created_by)
  values ('2026 performance, month by month (owner''s sheet)', '2026-12-16',
          'Copied from the owner''s spreadsheet. December is to 16 Dec.',
  $j$[
    {"month":"2026-01","label":"Jan-26","orders":9,"revenue":9340.00,"cos":1500.00,"other":0,"ad":613.57,"loan":0,"personal":0,"total_exp":2113.57,"profit":7226.43},
    {"month":"2026-02","label":"Feb-26","orders":4,"revenue":3800.00,"cos":642.00,"other":0,"ad":285.43,"loan":0,"personal":0,"total_exp":927.43,"profit":2872.57},
    {"month":"2026-03","label":"Mar-26","orders":1,"revenue":2000.00,"cos":451.00,"other":0,"ad":0,"loan":0,"personal":0,"total_exp":451.00,"profit":1549.00},
    {"month":"2026-04","label":"Apr-26","orders":0,"revenue":0,"cos":0,"other":0,"ad":0,"loan":0,"personal":0,"total_exp":0,"profit":0},
    {"month":"2026-05","label":"May-26","orders":1,"revenue":800.00,"cos":250.00,"other":0,"ad":0,"loan":0,"personal":0,"total_exp":250.00,"profit":550.00},
    {"month":"2026-06","label":"Jun-26","orders":6,"revenue":5280.00,"cos":1002.49,"other":25.00,"ad":950.00,"loan":0,"personal":0,"total_exp":1977.49,"profit":3302.51},
    {"month":"2026-07","label":"Jul-26","orders":17,"revenue":19120.00,"cos":3120.73,"other":574.41,"ad":2100.00,"loan":0,"personal":0,"total_exp":5795.14,"profit":13324.86},
    {"month":"2026-08","label":"Aug-26","orders":15,"revenue":15562.50,"cos":2191.90,"other":5738.09,"ad":0,"loan":0,"personal":0,"total_exp":7929.99,"profit":7632.51},
    {"month":"2026-09","label":"Sep-26","orders":7,"revenue":7600.00,"cos":1056.99,"other":0,"ad":0,"loan":0,"personal":0,"total_exp":1056.99,"profit":6543.01},
    {"month":"2026-10","label":"Oct-26","orders":4,"revenue":3950.00,"cos":631.61,"other":616.80,"ad":0,"loan":0,"personal":0,"total_exp":1248.41,"profit":2701.59},
    {"month":"2026-11","label":"Nov-26","orders":0,"revenue":0,"cos":0,"other":0,"ad":0,"loan":0,"personal":0,"total_exp":0,"profit":0},
    {"month":"2026-12","label":"Dec-26 (to 16 Dec)","orders":19,"revenue":15350.00,"cos":3066.82,"other":422.97,"ad":4700.00,"loan":0,"personal":0,"total_exp":8189.79,"profit":7160.21}
  ]$j$::jsonb, 'system (deploy)');
  insert into audit_log (user_email, action, entity, entity_label, details)
  values ('system (deploy)', 'create', 'financial_snapshot', '2026 performance, month by month (owner''s sheet)', jsonb_build_object('as_of', '2026-12-16', 'months', 12));
  insert into schema_once (name) values ('fin_snapshot_2026_12_16') on conflict do nothing;
end $$;

-- The months before the back office, from the same sheet: they count in the
-- Income Statement and every page that shows its figures (src/lib/earlyMonths.js).
create table if not exists early_months (
  month   text primary key,          -- 'YYYY-MM'
  orders  int not null default 0,
  revenue numeric(12,2) not null default 0,
  cos     numeric(12,2) not null default 0,   -- cost of sales and delivery
  ad      numeric(12,2) not null default 0,
  other   numeric(12,2) not null default 0
);
do $$
begin
  if exists (select 1 from schema_once where name = 'early_months_2026') then return; end if;
  insert into early_months (month, orders, revenue, cos, ad, other) values
    ('2026-01', 9, 9340.00, 1500.00, 613.57, 0),
    ('2026-02', 4, 3800.00,  642.00, 285.43, 0),
    ('2026-03', 1, 2000.00,  451.00, 0, 0),
    ('2026-04', 0, 0, 0, 0, 0),
    ('2026-05', 1,  800.00,  250.00, 0, 0),
    ('2026-06', 6, 5280.00, 1002.49, 950.00, 25.00)
  on conflict (month) do nothing;
  insert into schema_once (name) values ('early_months_2026') on conflict do nothing;
end $$;

-- ── BATCH CHARGES SHARED INTO PRODUCT COST ─────────────────────────────────
-- A batch's delivery, freight, duty and fees (its cost_type = 'extra' rows) are
-- shared out equally over every piece in the batch: two products at 300 with
-- 200 of delivery cost 400 each. That share is part of what a product cost:
--   purchase_orders.extra_share  the share per piece on each product line
--   products.extra_cost          the share from the product's latest batch,
--                                already inside products.cost_price
--   orders.extra_cost            the share for the batch the sold piece came
--                                from (the latest batch bought on or before the
--                                sale), already inside orders.unit_cost
-- Adding, changing or removing a charge on any batch, finished ones included,
-- works it all out again, sold pieces too, so cost of sales stays right.
alter table purchase_orders add column if not exists extra_share numeric(10,2) not null default 0;
-- When a batch arrived (set as it is marked received), so the Restock Planner
-- can learn how long each supplier takes from order to shelf.
alter table purchase_orders add column if not exists received_at timestamptz;
alter table products        add column if not exists extra_cost  numeric(10,2) not null default 0;
alter table orders          add column if not exists extra_cost  numeric(10,2) not null default 0;

-- The product a purchase line is for: its id, or for older lines its name.
create or replace function po_product_id(p_id uuid, p_name text) returns uuid
language sql stable as $$
  select coalesce(p_id, (select id from products where lower(btrim(name)) = lower(btrim(p_name)) order by created_at limit 1))
$$;

-- The share per piece for a product sold on day d: from its latest batch bought
-- on or before d, or, if every batch is later, from its first one.
create or replace function batch_share_for(pid uuid, d date) returns numeric
language sql stable as $$
  with lines as (
    select po.extra_share, po.order_date, po.created_at
      from purchase_orders po
     where coalesce(po.cost_type, '') <> 'extra'
       and (po.product_id = pid
            or (po.product_id is null and lower(btrim(po.product_name)) = (select lower(btrim(name)) from products where id = pid)))
  )
  select coalesce(
    (select extra_share from lines where order_date <= coalesce(d, current_date) order by order_date desc, created_at desc limit 1),
    (select extra_share from lines order by order_date asc nulls last, created_at asc limit 1),
    0)
$$;

create or replace function recalc_product_extras(pid uuid) returns void
language plpgsql as $$
declare
  p record; latest numeric;
begin
  if pid is null then return; end if;
  select id, name, cost_price, extra_cost into p from products where id = pid;
  if not found then return; end if;
  latest := coalesce((
    select po.extra_share from purchase_orders po
     where coalesce(po.cost_type, '') <> 'extra'
       and (po.product_id = pid or (po.product_id is null and lower(btrim(po.product_name)) = lower(btrim(p.name))))
     order by po.order_date desc nulls last, po.created_at desc limit 1), 0);
  -- A product with no cost price yet gets the share when its price is set.
  if coalesce(p.cost_price, 0) > 0 and p.extra_cost is distinct from latest then
    update products set cost_price = cost_price - extra_cost + latest, extra_cost = latest where id = pid;
    insert into audit_log (user_email, action, entity, entity_label, details)
    values ('system (batch charges)', 'update', 'product', p.name,
            jsonb_build_object('cost_price_before', p.cost_price, 'cost_price_after', p.cost_price - p.extra_cost + latest,
                               'batch_charges_each_before', p.extra_cost, 'batch_charges_each_after', latest));
  end if;
  -- Every sold piece: its recorded cost moves by the change in its batch share.
  -- Rows sold before costs were recorded start from the price before charges.
  update orders o set
    unit_cost  = coalesce(o.unit_cost - o.extra_cost, (select cost_price - extra_cost from products where id = pid)) + s.share,
    extra_cost = s.share
    from (select id, batch_share_for(pid, order_date) as share from orders where product_id = pid) s
   where o.id = s.id and o.extra_cost is distinct from s.share;
end $$;

create or replace function recalc_batch_extras(b text) returns void
language plpgsql as $$
declare
  charges numeric; pieces numeric; share numeric; pid uuid;
begin
  if b is null then return; end if;
  select coalesce(sum(qty * unit_cost) filter (where cost_type = 'extra'), 0),
         coalesce(sum(qty) filter (where coalesce(cost_type, '') <> 'extra'), 0)
    into charges, pieces from purchase_orders where batch_id = b;
  share := case when pieces > 0 then round(charges / pieces, 2) else 0 end;
  update purchase_orders set extra_share = case when coalesce(cost_type, '') = 'extra' then 0 else share end
   where batch_id = b and extra_share is distinct from (case when coalesce(cost_type, '') = 'extra' then 0 else share end);
  for pid in select distinct po_product_id(product_id, product_name) from purchase_orders
              where batch_id = b and coalesce(cost_type, '') <> 'extra' loop
    perform recalc_product_extras(pid);
  end loop;
end $$;

create or replace function purchase_orders_extras() returns trigger
language plpgsql as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;
  if tg_op <> 'INSERT' then
    perform recalc_batch_extras(old.batch_id);
    if old.batch_id is null and coalesce(old.cost_type, '') <> 'extra' then
      perform recalc_product_extras(po_product_id(old.product_id, old.product_name));
    end if;
  end if;
  if tg_op <> 'DELETE' then
    if tg_op = 'INSERT' or new.batch_id is distinct from old.batch_id then perform recalc_batch_extras(new.batch_id); end if;
    -- A product line with no batch carries no charges, but it can still be the
    -- product's latest purchase.
    if new.batch_id is null and coalesce(new.cost_type, '') <> 'extra' then
      perform recalc_product_extras(po_product_id(new.product_id, new.product_name));
    end if;
    -- A line now pointing at another product: the one it left changes too.
    if tg_op = 'UPDATE' and po_product_id(new.product_id, new.product_name) is distinct from po_product_id(old.product_id, old.product_name) then
      perform recalc_product_extras(po_product_id(old.product_id, old.product_name));
    end if;
  end if;
  return null;
end $$;
drop trigger if exists purchase_orders_extras on purchase_orders;
create trigger purchase_orders_extras after insert or update of qty, unit_cost, cost_type, batch_id, product_id, product_name, order_date or delete on purchase_orders
  for each row execute function purchase_orders_extras();

-- A product getting its first cost price (a batch received into stock, or a
-- new product made from one) gets its batch share on top straight away.
create or replace function products_first_cost_extras() returns trigger
language plpgsql as $$
declare latest numeric;
begin
  if pg_trigger_depth() > 1 then return new; end if;
  if coalesce(new.cost_price, 0) > 0 and coalesce(new.extra_cost, 0) = 0
     and (tg_op = 'INSERT' or coalesce(old.cost_price, 0) = 0) then
    latest := coalesce((
      select po.extra_share from purchase_orders po
       where coalesce(po.cost_type, '') <> 'extra'
         and (po.product_id = new.id or (po.product_id is null and lower(btrim(po.product_name)) = lower(btrim(new.name))))
       order by po.order_date desc nulls last, po.created_at desc limit 1), 0);
    new.cost_price := new.cost_price + latest;
    new.extra_cost := latest;
  end if;
  return new;
end $$;
drop trigger if exists products_first_cost_extras on products;
create trigger products_first_cost_extras before insert or update of cost_price on products
  for each row execute function products_first_cost_extras();

-- A new sale records the share for the batch it came from.
-- A line changed to another toy takes that toy's cost, instead of keeping the
-- cost of the one it replaced. (A closed month keeps the cost it was closed with.)
create or replace function orders_record_unit_cost() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    -- Its product was deleted. A line with no cost recorded reads as an extra
    -- cost (delivery, gift wrap), and this one is still a toy.
    if new.product_id is null and old.product_id is not null and new.unit_cost is null then new.unit_cost := 0; end if;
    if new.product_id is not distinct from old.product_id or old.order_date <= books_locked_through() then
      return new;
    end if;
    if new.product_id is not null then new.unit_cost := null; end if;
  end if;
  if new.product_id is not null then
    new.extra_cost := batch_share_for(new.product_id, new.order_date);
    if new.unit_cost is null then
      select cost_price - extra_cost + new.extra_cost into new.unit_cost from products where id = new.product_id;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists orders_unit_cost on orders;
create trigger orders_unit_cost before insert or update of product_id on orders
  for each row execute function orders_record_unit_cost();

-- Old sales with no cost of their own are costed at what the product costs
-- today. Deleting the product would lose that, so they take it with them.
create or replace function products_leave_cost() returns trigger
language plpgsql as $$
begin
  update orders set unit_cost = old.cost_price where product_id = old.id and unit_cost is null;
  return old;
end $$;
drop trigger if exists products_leave_cost on products;
create trigger products_leave_cost before delete on products
  for each row execute function products_leave_cost();

-- Once: share out the charges already on every batch.
do $$
declare b text;
begin
  if exists (select 1 from schema_once where name = 'batch_extras_2026_12') then return; end if;
  for b in select distinct batch_id from purchase_orders where batch_id is not null loop
    perform recalc_batch_extras(b);
  end loop;
  insert into schema_once (name) values ('batch_extras_2026_12') on conflict do nothing;
end $$;

-- Paid in dollars: the order stays in MVR; these record the dollars handed over
-- and the MVR-per-$1 rate used. Same on every line of an invoice (read one).
alter table orders add column if not exists paid_currency text default 'MVR';
alter table orders add column if not exists paid_usd numeric(12,2);
alter table orders add column if not exists usd_rate numeric(10,4);

-- Order Analysis: a cost changed for one batch is kept in dollars (unit_usd) and
-- follows that batch's rate; it never changes the supplier catalog.
alter table order_analysis_items add column if not exists unit_usd numeric(12,4);
alter table order_analysis_items add column if not exists cost_override boolean default false;

-- Batch orders keep the selling price planned in Order Analysis, so the batch
-- shows its profit even for toys not in inventory yet.
alter table purchase_orders add column if not exists sell_price numeric(10,2);
update purchase_orders po set sell_price = i.sell_price
  from order_analysis_items i
 where po.analysis_item_id = i.id and po.sell_price is null and coalesce(i.sell_price, 0) > 0;


-- Website orders get 24 hours to be checked. review_until is when an order still
-- "under review" is cancelled on its own; sending a slip back, or a new slip
-- arriving, starts another 24 hours. Staff-made orders never have one.
alter table orders add column if not exists review_until timestamptz;
update orders set review_until = now() + interval '24 hours'
 where channel = 'Website' and status = 'review' and review_until is null;
create index if not exists orders_review_until_idx on orders (review_until) where status = 'review';

-- A slip request is either a replacement for a slip that was no good ('replace')
-- or one more slip on top of those already sent, e.g. the transfer was short ('add').
alter table slip_requests add column if not exists kind text default 'replace';

-- Every slip after the first on an order (the first stays on orders.transfer_slip_url),
-- and slips that were sent back, kept so nothing is lost.
create table if not exists order_slips (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null,
  url text not null,
  state text default 'review',       -- review | ok | rejected
  created_at timestamptz default now()
);
create index if not exists order_slips_invoice_idx on order_slips (invoice_number);
create index if not exists order_slips_url_idx on order_slips (url);

-- Review links: staff make one for a toy (Back office → Website → Reviews) and send
-- it to the customer, on Instagram for example. The token is the only key the
-- customer holds, and it works once.
create table if not exists review_requests (
  token text primary key,
  product_id uuid not null references products(id) on delete cascade,
  customer_name text,
  created_at timestamptz default now(),
  used_at timestamptz
);
create index if not exists review_requests_product_idx on review_requests (product_id);

-- A review can carry several pictures (photo_url stays the first of them), and
-- staff can publish the stars and pictures without the words.
alter table product_reviews add column if not exists photos jsonb not null default '[]';
alter table product_reviews add column if not exists hide_comment boolean not null default false;

-- A review link keeps hold of the review it brought in, so the customer can open
-- it again to read it and change it once (edited_at). A change waits for staff again.
alter table review_requests add column if not exists review_id uuid references product_reviews(id) on delete set null;
alter table product_reviews add column if not exists edited_at timestamptz;
-- links used before this was kept: both rows were written in one transaction, so
-- they carry the very same time
update review_requests q set review_id = r.id
  from product_reviews r
 where q.review_id is null and q.used_at is not null
   and r.product_id = q.product_id and r.created_at = q.used_at;

-- Single pictures staff keep off the shop, and the Joy Club member a review
-- belongs to when it came through a link (Back office → Website → Reviews).
alter table product_reviews add column if not exists hidden_photos jsonb not null default '[]';
alter table product_reviews add column if not exists member_id uuid references loyalty_members(id) on delete set null;
create index if not exists product_reviews_member_idx on product_reviews (member_id) where member_id is not null;

-- The email a customer gives with a review sent through a link. Never shown on the
-- shop: it is how staff see that the reviewer has since become a member.
alter table product_reviews add column if not exists author_email text;

-- Each shopper's wishlist as it stands, for the back office's Website Traffic
-- page. One row per browser; the ids are the same made-up ones as site_events.
create table if not exists site_wishlists (
  visitor    text primary key,
  user_id    uuid references app_users(id) on delete set null,   -- once signed in
  items      jsonb not null default '[]'::jsonb,                 -- product ids, newest last
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),                 -- last time it changed
  seen_at    timestamptz not null default now()                  -- last time the shopper was here
);
create index if not exists site_wishlists_seen_idx on site_wishlists(seen_at desc);

-- The shop's own team looking at the shop: never counted or listed as visitors.
-- One such row marks the whole browser as ours, before and after it.
alter table site_events    add column if not exists staff boolean not null default false;
alter table site_carts     add column if not exists staff boolean not null default false;
alter table site_wishlists add column if not exists staff boolean not null default false;
create index if not exists site_events_user_idx on site_events(user_id) where user_id is not null;

-- ── STAFF LOGINS ────────────────────────────────────────────────────────────
-- What the back office calls somebody ("Welcome …"), their job, and which login
-- looks after the others (server/routes/staff.js).
alter table app_users add column if not exists short_name text;
alter table app_users add column if not exists title      text;
alter table app_users add column if not exists is_admin   boolean not null default false;

-- Passwords the back office made, so the Admin login can look one up. Encrypted
-- with a key that is not in the database, and not reachable through /api/db.
-- Gone the moment the person picks a password of their own.
-- The secret code the back office asks for after the password. One row, and only
-- a hash of it: nobody can read the code back. Not reachable through /api/db.
create table if not exists board_code (
  id     int primary key default 1 check (id = 1),
  hash   text not null,
  set_by text,
  set_at timestamptz not null default now()
);

create table if not exists staff_passwords (
  user_id    uuid primary key references app_users(id) on delete cascade,
  sealed     text not null,
  created_at timestamptz not null default now()
);

-- Somebody typing wrong passwords for a back office login, five or more times
-- (server/routes/auth.js). An empty email means one place trying many accounts.
create table if not exists login_alerts (
  id           uuid primary key default gen_random_uuid(),
  email        citext not null,
  ip           text not null,
  tries        int not null default 0,
  got_in       timestamptz,                 -- signed in from the same place afterwards
  acknowledged boolean not null default false,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  unique (email, ip)
);
create index if not exists login_alerts_seen_idx on login_alerts(last_seen desc);

-- The dollar account (src/lib/dollars.js): dollars bought with rufiyaa, and
-- what they were used for. 'amount' is the MVR a purchase cost; a use takes its
-- MVR from the cost or supplier payment it points at.
create table if not exists usd_movements (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('bought', 'used')),
  usd         numeric(12,2) not null check (usd > 0),
  amount      numeric(12,2),
  occurred_on date not null default current_date,
  book_id     text,                          -- 'expense:…' or 'spay:…'
  reference   text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists usd_movements_date_idx on usd_movements(occurred_on desc);

-- Contact details for the website, Dec 2026. Fills in only what was never set
-- (the bare instagram.com is the old placeholder), so anything typed in the back
-- office -> Website stays as it is.
update site_settings set data = data
    || case when coalesce(data->>'instagram', '') ~* '^https?://(www\.)?instagram\.com/?$' then '{"instagram": "https://www.instagram.com/bricksandjoy.mv/"}'::jsonb else '{}'::jsonb end
    || case when data ? 'facebook' then '{}'::jsonb else '{"facebook": "https://www.facebook.com/profile.php?id=61591379162520"}'::jsonb end
    || jsonb_build_object('business', '{"phone": "+960 999 8378"}'::jsonb || coalesce(data->'business', '{}'::jsonb))
  where id = 1;

-- Cash on delivery: change is asked for in the Note at checkout. The standard
-- wording is in src/shop/policies.js; this moves over a Payment Security page
-- that was saved from the back office with either of the earlier sentences.
update site_settings
   set data = jsonb_set(data, '{policies,payment}', to_jsonb(replace(replace(data #>> '{policies,payment}',
         'Please have the exact amount ready if you can.', 'Please have the exact amount ready. If you need change, write what you will pay with under Note at checkout so the delivery team can bring it.'),
         'If you can''t, ask us for change when we contact you to confirm your order, and tell us which note you will pay with so the delivery team can bring it.', 'If you need change, write what you will pay with under Note at checkout so the delivery team can bring it.')))
 where data #>> '{policies,payment}' like '%Please have the exact amount ready if you can.%'
    or data #>> '{policies,payment}' like '%If you can''t, ask us for change when we contact you to confirm your order%';

-- ── MY TASKS ────────────────────────────────────────────────────────────────
-- Who holds each role, and who does its work for now (server/lib/roleTasks.js).
-- Changed by the Admin login on the Security page. Not reachable through /api/db.
create table if not exists role_holders (
  role       text primary key check (role in ('ceo', 'cfo', 'coo')),
  holder_id  uuid references app_users(id) on delete set null,
  cover_id   uuid references app_users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- One row for each time a repeating task was done. The tasks themselves are in
-- server/lib/roleTasks.js; due_on is the day this turn of the task was due.
create table if not exists role_task_ticks (
  task_key      text not null,
  due_on        date not null,
  done_by       uuid references app_users(id) on delete set null,
  done_by_email text,                       -- kept if the login is ever deleted
  done_at       timestamptz not null default now(),
  primary key (task_key, due_on)
);
-- The daily tasks that only come up when something is waiting: one row for each
-- day there was. waiting is what is left to do, handled what was ticked off.
create table if not exists role_task_days (
  task_key text not null,
  on_day   date not null,
  waiting  text[] not null default '{}',
  handled  text[] not null default '{}',
  primary key (task_key, on_day)
);

-- ── KPIs, BUDGET, MONEY POTS, REQUESTS AND MONTH CLOSING ────────────────────
-- Written only by server/routes/plan.js, which checks the caller's role. Not
-- reachable through /api/db. The shop's own targets and limits live in here, never
-- in the code: the repository is public.
create table if not exists plan_settings (
  key        text primary key check (key in ('targets', 'pots', 'rules', 'batches')),
  value      jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists budget_months (
  month       text primary key check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  lines       jsonb not null,
  status      text not null default 'waiting' check (status in ('waiting', 'approved', 'sent_back')),
  set_by      uuid references app_users(id) on delete set null,
  set_by_name text,
  set_at      timestamptz not null default now(),
  answered_by_name text,
  answered_at timestamptz,
  note        text
);

create table if not exists money_requests (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null,
  what         text not null,
  amount       numeric(12,2),
  receipt_url  text,
  asked_by     uuid references app_users(id) on delete set null,
  asked_by_name text not null,
  needs        text[] not null default '{}',          -- roles that have to say yes
  yes          jsonb not null default '[]',           -- [{ role, by, name, at }]
  status       text not null default 'waiting' check (status in ('waiting', 'approved', 'sent_back', 'paid', 'withdrawn')),
  note         text,
  answered_by_name text,
  answered_at  timestamptz,
  paid_by_name text,
  paid_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists money_requests_status on money_requests (status, created_at desc);

create table if not exists closing_steps (
  month   text not null,
  step    text not null,
  done_by_name text,
  done_at timestamptz not null default now(),
  primary key (month, step)
);

-- What was decided about a red number, and the few numbers nothing else records
create table if not exists kpi_actions (
  month  text not null,
  kpi    text not null,
  action text not null,
  owner  text not null,
  due_on date not null,
  set_by_name text,
  set_at timestamptz not null default now(),
  primary key (month, kpi)
);
create table if not exists kpi_records (
  month  text not null,
  key    text not null,
  value  numeric not null,
  set_by_name text,
  set_at timestamptz not null default now(),
  primary key (month, key)
);

-- The shelf changes every day, so its month-end figures are kept as they pass
create table if not exists stock_months (
  month        text primary key,
  out_of_stock integer not null,
  sell_value   numeric(14,2) not null,
  updated_at   timestamptz not null default now()
);

-- Corrections typed into a pot, such as moving profit into stock
create table if not exists pot_moves (
  id       uuid primary key default gen_random_uuid(),
  pot      text not null,
  amount   numeric(12,2) not null,
  reason   text not null,
  moved_on date not null,
  by_name  text,
  created_at timestamptz not null default now()
);

-- The day an order was really delivered, to compare with the promised day.
-- Orders delivered before this column existed have none and are left out.
alter table orders add column if not exists delivered_on date;

-- A CLOSED MONTH STAYS CLOSED. The app asks first, but these are what hold: money
-- dated on or before the lock cannot be added, changed or removed by any page.
-- Slips, notes and references can still be added.
create or replace function books_locked_through() returns date language sql stable as
  $$ select max(locked_through) from period_locks $$;

-- Arguments: the date column, then the columns that change the figures
create or replace function keep_books_closed() returns trigger language plpgsql as $$
declare
  through date := books_locked_through();
  was jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  now_ jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  hit date;
  col text;
  changed boolean := tg_op <> 'UPDATE';
begin
  if through is not null then
    if tg_op = 'UPDATE' then
      foreach col in array tg_argv loop
        if was -> col is distinct from now_ -> col then changed := true; end if;
      end loop;
    end if;
    hit := least((was ->> tg_argv[0])::date, (now_ ->> tg_argv[0])::date);
    if changed and hit <= through then
      raise exception 'The books are closed up to %. Put the correction in the current month instead.', to_char(through, 'FMDD Mon YYYY')
        using errcode = 'BNJ01';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists books_closed on expenses;
create trigger books_closed before insert or update or delete on expenses for each row
  execute function keep_books_closed('expense_date', 'amount', 'category', 'paid_from', 'usd_credited', 'usd_amount', 'ad_rate');
drop trigger if exists books_closed on supplier_payments;
create trigger books_closed before insert or update or delete on supplier_payments for each row
  execute function keep_books_closed('payment_date', 'amount');
drop trigger if exists books_closed on loan_payments;
create trigger books_closed before insert or update or delete on loan_payments for each row
  execute function keep_books_closed('paid_on', 'amount', 'principal', 'profit');
-- Borrowed money sits on the balance sheet from the day it came, until it is
-- repaid or the loan is settled
drop trigger if exists books_closed on loans;
create trigger books_closed before insert or update or delete on loans for each row
  execute function keep_books_closed('received_date', 'amount', 'received_in');
drop trigger if exists settled_closed on loans;
create trigger settled_closed before insert or update or delete on loans for each row
  execute function keep_books_closed('settled_on', 'status', 'amount');
drop trigger if exists books_closed on cash_movements;
create trigger books_closed before insert or update or delete on cash_movements for each row
  execute function keep_books_closed('occurred_on', 'amount', 'kind');
drop trigger if exists books_closed on usd_movements;
create trigger books_closed before insert or update or delete on usd_movements for each row
  execute function keep_books_closed('occurred_on', 'amount', 'usd', 'kind');

-- Orders are different: one placed in a closed month can still be delivered, paid
-- or returned later. It was not in the closed figures if it was neither paid nor
-- delivered by then, so it becomes a sale of the day that happens.
create or replace function keep_orders_closed() returns trigger language plpgsql as $$
declare
  through date := books_locked_through();
  today date := (now() at time zone 'Indian/Maldives')::date;
  was boolean := false;
  is_ boolean := false;
begin
  if tg_op <> 'INSERT' then
    was := (old.status <> 'cancelled' and (old.status = 'delivered' or coalesce(old.payment_status, '') = 'paid'))
        or (old.status = 'cancelled' and coalesce(old.refund_amount, 0) > 0);
  end if;
  if tg_op <> 'DELETE' then
    is_ := (new.status <> 'cancelled' and (new.status = 'delivered' or coalesce(new.payment_status, '') = 'paid'))
        or (new.status = 'cancelled' and coalesce(new.refund_amount, 0) > 0);
    if new.status = 'delivered' and (tg_op = 'INSERT' or old.status is distinct from 'delivered') then
      new.delivered_on := coalesce(new.delivered_on, today);
    elsif new.status not in ('delivered', 'cancelled') then
      new.delivered_on := null;
    end if;
  end if;

  if through is not null then
    if was and old.order_date <= through and (tg_op = 'DELETE' or not is_
        or (old.order_date, old.qty, old.unit_price, old.discount)
           is distinct from (new.order_date, new.qty, new.unit_price, new.discount))
       or (is_ and new.order_date <= through and was and old.order_date > through)
       or (tg_op = 'INSERT' and is_ and new.order_date <= through) then
      raise exception 'The books are closed up to %. Put the correction in the current month instead.', to_char(through, 'FMDD Mon YYYY')
        using errcode = 'BNJ01';
    end if;
    -- A batch cost entered late is spread over past orders (batch_share_for);
    -- the closed ones keep the cost they were closed with
    if tg_op = 'UPDATE' and was and old.order_date <= through then
      new.unit_cost := old.unit_cost;
      new.extra_cost := old.extra_cost;
    end if;
    if tg_op = 'UPDATE' and is_ and not was and new.order_date <= through and today > through then
      new.order_date := today;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists books_closed on orders;
create trigger books_closed before insert or update or delete on orders for each row
  execute function keep_orders_closed();

-- Which shelf an order's toy was taken from (a name from products.locations),
-- so a cancelled or deleted order puts it back on the same one
alter table orders add column if not exists stock_place text;
-- The boat an island order goes on: { island, address, name, phone, spot, time },
-- or { door: true } when staff changed a boat order to door delivery
alter table orders add column if not exists boat jsonb;

-- Software and services the shop pays for (back office → Subscriptions).
-- The period is `months` long (1 monthly, 12 yearly, or any number) and `price`
-- is for one whole period. `expires_on` is the end of the period it was in when
-- last saved: while `renews` is on the page rolls it forward by itself, and once
-- it is off that is the day the subscription runs out.
create table if not exists subscriptions (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  logo_url    text,
  login_email text,
  description text,
  price       numeric(12,2) not null default 0 check (price >= 0),
  currency    text not null default 'USD' check (currency in ('USD', 'MVR')),
  months      integer not null default 1 check (months between 1 and 120),
  start_date  date not null,
  expires_on  date not null,
  renews      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Encrypted, and only reached through server/routes/subscriptions.js
create table if not exists subscription_passwords (
  subscription_id uuid primary key references subscriptions(id) on delete cascade,
  sealed text not null,
  set_at timestamptz not null default now()
);

-- Some renew on the day they expire, others some days before or after it:
-- the renew date is expires_on plus this many days
alter table subscriptions add column if not exists renew_gap integer not null default 0 check (renew_gap between -400 and 400);

-- A cost that paid for a subscription, and the first day of the period it paid for
alter table expenses add column if not exists subscription_id uuid references subscriptions(id) on delete set null;
alter table expenses add column if not exists subscription_period date;
create index if not exists expenses_subscription on expenses (subscription_id) where subscription_id is not null;

-- Several periods paid together: the first days of the others it also paid for
alter table expenses add column if not exists subscription_also jsonb not null default '[]'::jsonb;

-- ── DECEMBER 2026 META ADS, BROUGHT UP TO DATE ONCE ─────────────────────────
-- From the owner's Ads screen on 1 Jan 2027. Meta showed how many days each ad
-- ran but not which, so the dates are worked out and the note on the campaign
-- says so; only the New Year ad's last day (6 Jan) is the owner's own word. A campaign already here for December is only filled up: higher
-- numbers than these, and dates typed by hand, stay.
do $$
declare
  c jsonb; cid uuid; acct text; added int := 0; filled int := 0;
  why constant text := 'Dates worked out from how many days Meta showed. Correct them with the pencil if they are wrong.';
begin
  if exists (select 1 from schema_once where name = 'ads_2026_december') then return; end if;
  select ad_account into acct from ad_campaigns where platform = 'Meta' and ad_account is not null order by start_date desc, created_at desc limit 1;
  for c in select * from jsonb_array_elements($j$[
    {"n":"Tulip Bouquet 576 pcs","like":"%tulip%","s":"2026-12-16","e":"2026-12-20","st":"ended","usd":11.95,"v":26262,"r":15927,"pv":524},
    {"n":"Ferrari SF-24 1361 pcs","like":"%ferrari%sf%24%","s":"2026-12-21","e":"2026-12-23","st":"ended","usd":7.93,"v":15933,"r":9092,"pv":380},
    {"n":"Our website is finally here","like":"%website%","s":"2026-12-23","e":"2026-12-25","st":"ended","usd":7.94,"v":12925,"r":6749,"pv":369},
    {"n":"New Year sale, 15% off","like":"%new year%","s":"2026-12-26","e":"2027-01-06","sure":true,"st":"running","usd":28.97,"v":34292,"r":12109,"pv":1105}
  ]$j$::jsonb) loop
    cid := null;
    select a.id into cid from ad_campaigns a
      left join ad_campaign_months m on m.campaign_id = a.id and m.month = '2026-12'
     where a.platform = 'Meta' and a.name ilike (c->>'like') and (m.id is not null or a.start_date between '2026-12-01' and '2026-12-31')
     order by m.usd_spent desc nulls last limit 1;
    if cid is null then
      insert into ad_campaigns (name, platform, ad_account, promoted_post, goal, start_date, end_date, status, notes, usd_spent, spend)
      values (c->>'n', 'Meta', coalesce(acct, 'Current account'), c->>'n', 'profile visits', (c->>'s')::date, (c->>'e')::date, c->>'st', why, 0, 0)
      returning id into cid;
      added := added + 1;
    else
      update ad_campaigns set
        notes = case when start_date = '2026-12-01' or (end_date is null and c->>'e' is not null) then concat_ws(' ', nullif(notes, ''), why) else notes end,
        end_date = case when c ? 'sure' then (c->>'e')::date else coalesce(end_date, greatest((c->>'e')::date, start_date)) end,
        start_date = case when start_date = '2026-12-01' and coalesce(end_date, '9999-12-31') >= (c->>'s')::date then (c->>'s')::date else start_date end,
        status = case when c->>'st' = 'ended' then 'ended' else status end,
        updated_at = now()
      where id = cid;
      filled := filled + 1;
    end if;
    insert into ad_campaign_months (campaign_id, month, usd_spent, impressions, reach, profile_visits)
    values (cid, '2026-12', (c->>'usd')::numeric, (c->>'v')::int, (c->>'r')::int, (c->>'pv')::int)
    on conflict (campaign_id, month) do update set
      usd_spent = greatest(ad_campaign_months.usd_spent, excluded.usd_spent),
      impressions = greatest(ad_campaign_months.impressions, excluded.impressions),
      reach = greatest(ad_campaign_months.reach, excluded.reach),
      profile_visits = greatest(ad_campaign_months.profile_visits, excluded.profile_visits),
      updated_at = now();
    update ad_campaigns set usd_spent = (select coalesce(sum(usd_spent), 0) from ad_campaign_months where campaign_id = cid) where id = cid;
    insert into audit_log (user_email, action, entity, entity_label, details)
    values ('system (deploy)', 'update', 'ad_campaign', c->>'n', jsonb_build_object('via', 'Meta Ads screen, 1 Jan 2027', 'month', '2026-12', 'usd_spent', c->'usd'));
  end loop;
  insert into schema_once (name) values ('ads_2026_december') on conflict do nothing;
  raise notice 'december ads: % added, % filled in', added, filled;
end $$;

-- Who saw an ad, typed over from Meta's "View insights" (src/components/AdAudience.js)
alter table ad_campaigns add column if not exists audience_split jsonb;

-- December 2026 Meta ads: real dates, link clicks, likes and who saw them, filled
-- in once from the owner's "View insights" screenshots of 1 Jan 2027. Ages are
-- read off Meta's chart. $30 for the New Year ad's December is the owner's figure.
do $$
declare
  c jsonb; cid uuid; filled int := 0;
  guess constant text := 'Dates worked out from how many days Meta showed. Correct them with the pencil if they are wrong.';
begin
  if exists (select 1 from schema_once where name = 'ads_2026_december_insights') then return; end if;
  for c in select * from jsonb_array_elements($j$[
    {"like":"%ducati%","s":"2026-12-07","e":"2026-12-11","clicks":584,"likes":61,"a":{"gender":{"women":45.1,"men":53.6,"other":1.3},"about":true,"ages":{"18-24":{"women":20,"men":21},"25-34":{"women":17,"men":24},"35-44":{"women":7,"men":8},"45-54":{"women":1,"men":1}},"shown":[{"name":"Instagram Reels","n":7078},{"name":"Instagram feed","n":6464},{"name":"Instagram stories","n":3111},{"name":"Explore home","n":184}],"places":[{"name":"Kaafu Atoll","n":10502},{"name":"Haa Dhaalu Atoll","n":621},{"name":"Addu Atoll","n":474},{"name":"Baa Atoll","n":443},{"name":"Gaafu Alif Atoll","n":352},{"name":"Alif Alif Atoll","n":284},{"name":"Laamu Atoll","n":224},{"name":"Lhaviyani Atoll","n":224},{"name":"Noonu Atoll","n":188},{"name":"Shaviyani Atoll","n":183}]}},
    {"like":"%pink rose%","s":"2026-12-11","e":"2026-12-15","clicks":895,"likes":119,"a":{"gender":{"women":77.4,"men":21.4,"other":1.2},"about":true,"ages":{"18-24":{"women":38,"men":11},"25-34":{"women":29,"men":9},"35-44":{"women":8,"men":2},"45-54":{"women":2,"men":0}},"shown":[{"name":"Instagram feed","n":6669},{"name":"Instagram Reels","n":6016},{"name":"Instagram stories","n":4168},{"name":"Explore home","n":310}],"places":[{"name":"Kaafu Atoll","n":10425},{"name":"Haa Dhaalu Atoll","n":568},{"name":"Addu Atoll","n":418},{"name":"Baa Atoll","n":326},{"name":"Gaafu Alif Atoll","n":277},{"name":"Laamu Atoll","n":223},{"name":"Alif Alif Atoll","n":209},{"name":"Shaviyani Atoll","n":185}]}},
    {"like":"%tulip%","s":"2026-12-16","e":"2026-12-20","clicks":552,"likes":76,"a":{"gender":{"women":73.8,"men":25.1,"other":1.1},"about":true,"ages":{"18-24":{"women":35,"men":12},"25-34":{"women":28,"men":11},"35-44":{"women":8,"men":2},"45-54":{"women":2,"men":0}},"shown":[{"name":"Instagram feed","n":7348},{"name":"Instagram Reels","n":6424},{"name":"Instagram stories","n":4653},{"name":"Explore home","n":544}],"places":[{"name":"Kaafu Atoll","n":12032},{"name":"Haa Dhaalu Atoll","n":660},{"name":"Addu Atoll","n":483},{"name":"Baa Atoll","n":373},{"name":"Gaafu Alif Atoll","n":333},{"name":"Laamu Atoll","n":256},{"name":"Alif Alif Atoll","n":233},{"name":"Shaviyani Atoll","n":208},{"name":"Lhaviyani Atoll","n":199},{"name":"Noonu Atoll","n":168}]}},
    {"like":"%ferrari%sf%24%","s":"2026-12-19","e":"2026-12-22","clicks":405,"likes":59,"a":{"gender":{"women":55.2,"men":43.7,"other":1.1},"about":true,"ages":{"18-24":{"women":27,"men":17},"25-34":{"women":20,"men":20},"35-44":{"women":7,"men":6},"45-54":{"women":1,"men":1}},"shown":[{"name":"Instagram feed","n":4368},{"name":"Instagram Reels","n":4366},{"name":"Instagram stories","n":2332},{"name":"Explore home","n":139}],"places":[{"name":"Kaafu Atoll","n":6845},{"name":"Haa Dhaalu Atoll","n":367},{"name":"Addu Atoll","n":307},{"name":"Baa Atoll","n":233},{"name":"Gaafu Alif Atoll","n":229},{"name":"Alif Alif Atoll","n":142},{"name":"Lhaviyani Atoll","n":137},{"name":"Laamu Atoll","n":126},{"name":"Shaviyani Atoll","n":117},{"name":"Noonu Atoll","n":109}]}},
    {"like":"%website%","s":"2026-12-24","e":"2026-12-26","clicks":383,"likes":17,"a":{"gender":{"women":41.7,"men":56.7,"other":1.6},"about":true,"ages":{"18-24":{"women":22,"men":22},"25-34":{"women":15,"men":28},"35-44":{"women":4,"men":6},"45-54":{"women":1,"men":1}},"shown":[{"name":"Instagram feed","n":5842},{"name":"Instagram Reels","n":1161},{"name":"Instagram stories","n":873},{"name":"Explore home","n":72}],"places":[{"name":"Kaafu Atoll","n":5561},{"name":"Haa Dhaalu Atoll","n":217},{"name":"Addu Atoll","n":202},{"name":"Baa Atoll","n":126},{"name":"Gaafu Alif Atoll","n":119},{"name":"Alif Alif Atoll","n":83},{"name":"Shaviyani Atoll","n":83},{"name":"Laamu Atoll","n":81},{"name":"Lhaviyani Atoll","n":79},{"name":"Gnaviyani Atoll","n":59}]}},
    {"like":"%new year%","s":"2026-12-26","e":"2027-01-06","clicks":1124,"likes":36,"usd":30,"note":"December is set to $30 ($5 a day, 26 to 31 Dec). Meta showed $28.97.","a":{"gender":{"women":42.7,"men":55.8,"other":1.5},"about":true,"ages":{"18-24":{"women":18,"men":20},"25-34":{"women":17,"men":27},"35-44":{"women":6,"men":8},"45-54":{"women":1,"men":1}},"shown":[{"name":"Instagram feed","n":9565},{"name":"Instagram Reels","n":3233},{"name":"Instagram stories","n":2354},{"name":"Explore home","n":343}],"places":[{"name":"Kaafu Atoll","n":9697},{"name":"Haa Dhaalu Atoll","n":460},{"name":"Baa Atoll","n":317},{"name":"Addu Atoll","n":299},{"name":"Gaafu Alif Atoll","n":227},{"name":"Alif Alif Atoll","n":201},{"name":"Lhaviyani Atoll","n":169},{"name":"Laamu Atoll","n":166},{"name":"Shaviyani Atoll","n":162},{"name":"Noonu Atoll","n":112}]}}
  ]$j$::jsonb) loop
    cid := null;
    select a.id into cid from ad_campaigns a join ad_campaign_months m on m.campaign_id = a.id and m.month = '2026-12'
     where a.platform = 'Meta' and a.name ilike (c->>'like') order by m.usd_spent desc limit 1;
    continue when cid is null;
    update ad_campaign_months set
      usd_spent = coalesce((c->>'usd')::numeric, usd_spent),
      clicks = greatest(clicks, (c->>'clicks')::int), likes = greatest(likes, (c->>'likes')::int), updated_at = now()
    where campaign_id = cid and month = '2026-12';
    update ad_campaigns set
      start_date = (c->>'s')::date, end_date = (c->>'e')::date,
      notes = nullif(concat_ws(' ', nullif(trim(replace(coalesce(notes, ''), guess, '')), ''), c->>'note'), ''),
      audience_split = coalesce(audience_split, c->'a'),
      usd_spent = (select coalesce(sum(usd_spent), 0) from ad_campaign_months where campaign_id = cid), updated_at = now()
    where id = cid;
    insert into audit_log (user_email, action, entity, entity_label, details)
    select 'system (deploy)', 'update', 'ad_campaign', name, jsonb_build_object('via', 'Meta insights, 1 Jan 2027', 'start_date', start_date, 'end_date', end_date, 'usd_spent', usd_spent)
      from ad_campaigns where id = cid;
    filled := filled + 1;
  end loop;
  insert into schema_once (name) values ('ads_2026_december_insights') on conflict do nothing;
  raise notice 'december ad insights: % of 6 ads filled in', filled;
end $$;

-- A key that only reads the shop's figures, for 7 days (server/routes/reportKey.js).
-- Only its hash is kept, and the general API can't reach this table.
create table if not exists report_keys (
  id           uuid primary key default gen_random_uuid(),
  key_hash     text unique not null,
  made_by      text,
  made_at      timestamptz not null default now(),
  expires_at   timestamptz not null,
  last_used_at timestamptz,
  uses         integer not null default 0
);

-- Malé area orders come to the building entrance, not "to your door". A Delivery
-- Policy saved from the back office is reworded once; later edits stand.
update site_settings
   set data = jsonb_set(data, '{policies,delivery}', to_jsonb(replace(data #>> '{policies,delivery}',
         'Malé and Hulhumalé, to your door', 'Malé and Hulhumalé, to your building entrance')))
 where data #>> '{policies,delivery}' like '%Malé and Hulhumalé, to your door%'
   and not exists (select 1 from schema_once where name = 'building_entrance_2027_01');
insert into schema_once (name) values ('building_entrance_2027_01') on conflict do nothing;
