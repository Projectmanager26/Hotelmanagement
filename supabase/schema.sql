-- ============================================================================
-- RESTAURANT OS PRO v5.0 — FULL HARDENED SCHEMA, SECURITY & SEED
-- ============================================================================
-- Security & Performance:
--   * FORCE ROW LEVEL SECURITY on ALL tables (zero anon/authenticated access)
--   * Explicit REVOKE ALL from public, anon, authenticated
--   * Fixed search_path on all SECURITY DEFINER functions
--   * Salted Blowfish (pgcrypto gen_salt('bf', 10)) + min 6-char passwords
--   * Single-RPC public menu bundle + composite indexes for instant QR load
-- ============================================================================

-- 1. CLEAN RESET
drop table if exists public.audit_logs cascade;
drop table if exists public.rate_limits cascade;
drop table if exists public.customer_feedback cascade;
drop table if exists public.service_pings cascade;
drop table if exists public.custom_services cascade;
drop table if exists public.orders cascade;
drop table if exists public.reservations cascade;
drop table if exists public.table_sessions cascade;
drop table if exists public.customers cascade;
drop table if exists public.inventory_items cascade;
drop table if exists public.dining_tables cascade;
drop table if exists public.menu_items cascade;
drop table if exists public.categories cascade;
drop table if exists public.staff_users cascade;
drop table if exists public.restaurant_config cascade;
drop table if exists public.shops cascade;

drop function if exists public.upsert_staff_account(text, text, text, text, text) cascade;
drop function if exists public.verify_staff_login(text, text) cascade;
drop function if exists public.change_staff_password(uuid, text, text) cascade;
drop function if exists public.get_public_menu_bundle(text) cascade;

create extension if not exists "pgcrypto";

-- 2. RESTAURANT CONFIG (Single row: id = 1)
create table public.restaurant_config (
  id integer primary key default 1 check (id = 1),
  name text not null default 'Spice Garden',
  tagline text default 'Authentic Flavors, Served Fresh',
  shop_type text default 'Fine Dining Restaurant',
  logo_emoji text default '🍛',
  logo_path text default '',
  banner_path text default '',
  banner_title text default 'Chef''s Specials Today',
  accent_color text default '#ff6b35',
  currency text default '₹',
  second_lang_label text default 'हिंदी',
  languages jsonb not null default '[{"code":"en","label":"English"},{"code":"hi","label":"हिंदी"},{"code":"gu","label":"ગુજરાતી"}]'::jsonb,
  voice_accent text not null default 'en-IN',

  -- Custom Admin Welcome Message shown on QR Open
  welcome_msg text default 'Welcome! Browse our fresh menu and order directly from your table.',

  -- Subscription & Quotas (Super Admin)
  subscription_active boolean not null default true,
  subscription_expires_at date default (current_date + interval '30 days')::date,
  max_staff integer not null default 20,
  max_tables integer not null default 40,
  max_menu_items integer not null default 200,

  -- Kitchen Controls
  kitchen_paused boolean not null default false,
  kitchen_pause_msg text default 'Kitchen is temporarily paused. Please check back in a few minutes.',
  chef_can_reject boolean not null default true,
  show_request_bill_btn boolean not null default true,

  -- Strict Geofencing + Custom Out-of-Area Popup
  geo_enabled boolean not null default false,
  geo_lat double precision default 22.3072,
  geo_lng double precision default 73.1812,
  geo_radius_m integer default 120,
  geo_block_title text default 'You Are Outside Our Dining Area',
  geo_block_msg text default 'Table QR ordering is only available inside the restaurant. Visit us or check our links below:',
  geo_links jsonb not null default '[{"emoji":"📍","label":"Get Directions (Google Maps)","url":"https://maps.google.com"},{"emoji":"🌐","label":"Visit Our Website","url":"https://example.com"}]'::jsonb,

  -- Loyalty Tiers Config
  loyalty_tiers jsonb not null default '[
    {"name":"Bronze","min_spend":0,"emoji":"🥉","perk":"Standard Dining"},
    {"name":"Silver","min_spend":2000,"emoji":"🥈","perk":"Priority Seating"},
    {"name":"Gold","min_spend":6000,"emoji":"🥇","perk":"Advance Reservations + Priority"},
    {"name":"VIP","min_spend":15000,"emoji":"👑","perk":"VIP Lounge & Complimentary Welcome Drink"}
  ]'::jsonb,

  -- Pluggable Mail App Config (No Hardcoding)
  mail_config jsonb not null default '{
    "enabled": false,
    "provider": "webhook",
    "endpoint_url": "",
    "api_key": "",
    "owner_email": "",
    "report_day": "Monday",
    "include_sales": true,
    "include_rejections": true,
    "include_feedback": true
  }'::jsonb,

  -- Role Failover Config
  role_config jsonb not null default '{
    "chef_enabled": true,
    "waiter_enabled": true,
    "manager_enabled": true,
    "chef_can_edit_menu": false
  }'::jsonb,

  updated_at timestamptz default now()
);

-- 3. STAFF USERS
create table public.staff_users (
  id uuid primary key default gen_random_uuid(),
  login_id text unique not null,
  password_hash text not null,
  name text not null,
  role text not null check (role in ('superadmin', 'admin', 'manager', 'chef', 'waiter')),
  assigned_zone text default 'All',
  on_duty boolean not null default false,
  last_clock_in timestamptz,
  active boolean not null default true,
  created_at timestamptz default now()
);

-- 4. CUSTOMERS (Optional Registration + Loyalty Tiers)
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text unique not null,
  visits integer not null default 1,
  lifetime_spend numeric(12,2) not null default 0,
  tier text not null default 'Bronze',
  notes text default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 5. CATEGORIES
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_alt text default '',
  translations jsonb not null default '{}'::jsonb,
  emoji text default '🍽️',
  sort_order integer default 0,
  created_at timestamptz default now()
);

-- 6. MENU ITEMS
create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete cascade,
  name text not null,
  name_alt text default '',
  description text default '',
  description_alt text default '',
  translations jsonb not null default '{}'::jsonb,
  price numeric(10,2) not null default 0 check (price >= 0),
  emoji text default '🍛',
  photo_path text default '',
  model_3d_path text default '',
  dietary text default 'veg' check (dietary in ('veg', 'nonveg', 'jain')),
  is_spicy boolean not null default false,
  is_special boolean not null default false,
  prep_mins integer not null default 15,
  available boolean not null default true,
  stock_count integer,
  schedule_slot text default 'all' check (schedule_slot in ('all', 'breakfast', 'lunch', 'dinner')),
  variants jsonb not null default '[]'::jsonb,
  addons jsonb not null default '[]'::jsonb,
  upsell_ids jsonb not null default '[]'::jsonb,
  sort_order integer default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 7. DINING TABLES (Floor Plan Matrix + Status + Active Session)
create table public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  display_name text default '',
  seats integer default 4,
  zone text default 'Main Hall',
  status text not null default 'ready' check (status in ('ready', 'active', 'reserved', 'cleaning')),
  custom_welcome text default '',
  active_session_id uuid,
  created_at timestamptz default now()
);

-- 8. TABLE SESSIONS (Opt-In / Opt-Out for Exact Bill Valuation)
create table public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.dining_tables(id) on delete cascade,
  table_name text not null,
  guest_name text default 'Guest',
  guest_phone text default '',
  customer_id uuid references public.customers(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'closed')),
  total_orders numeric(10,2) not null default 0,
  total_services numeric(10,2) not null default 0,
  grand_total numeric(10,2) not null default 0,
  opened_at timestamptz default now(),
  closed_at timestamptz,
  closed_by text default ''
);

-- 9. RESERVATIONS (Admin & Registered Customer Advance Bookings)
create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  table_id uuid references public.dining_tables(id) on delete set null,
  table_name text default 'Any',
  guest_name text not null,
  guest_phone text not null,
  party_size integer not null default 2,
  reserved_for timestamptz not null,
  notes text default '',
  status text not null default 'confirmed' check (status in ('pending', 'confirmed', 'seated', 'cancelled')),
  created_at timestamptz default now()
);

-- 10. INVENTORY & KITCHEN STOCK
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text default 'Ingredients',
  quantity numeric(10,2) not null default 0,
  unit text default 'kg',
  min_threshold numeric(10,2) not null default 5,
  updated_at timestamptz default now()
);

-- 11. CUSTOM OPTIONAL SERVICES (Free or Paid)
create table public.custom_services (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  emoji text default '🛎️',
  price numeric(10,2) not null default 0 check (price >= 0),
  active boolean not null default true,
  sort_order integer default 0,
  created_at timestamptz default now()
);

-- 12. ORDERS (QR, POS, Counter/Receptionist + Session Linked)
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null,
  session_id uuid references public.table_sessions(id) on delete set null,
  table_id uuid references public.dining_tables(id) on delete set null,
  table_name text not null default 'COUNTER',
  table_zone text default 'Main Hall',
  guest_name text default 'Guest',
  guest_phone text default '',
  items jsonb not null default '[]'::jsonb,
  subtotal numeric(10,2) not null default 0,
  total numeric(10,2) not null default 0,
  status text not null default 'new' check (status in ('new', 'prep', 'ready', 'served', 'completed', 'rejected')),
  notes text default '',
  source text default 'qr' check (source in ('qr', 'pos', 'counter')),
  chef_id uuid references public.staff_users(id) on delete set null,
  chef_name text default '',
  chef_message text default '',
  rejected_by text default '',
  rejected_reason text default '',
  waiter_id uuid references public.staff_users(id) on delete set null,
  waiter_name text default '',
  target_prep_mins integer default 15,
  prep_started_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 13. SERVICE PINGS (Qty + Price + Session Linked)
create table public.service_pings (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references public.table_sessions(id) on delete set null,
  table_id uuid references public.dining_tables(id) on delete set null,
  table_name text not null,
  table_zone text default 'Main Hall',
  guest_name text default 'Guest',
  ping_type text not null,
  label text not null,
  qty integer not null default 1 check (qty >= 1),
  unit_price numeric(10,2) not null default 0,
  price numeric(10,2) not null default 0,
  resolved boolean not null default false,
  resolved_by text default '',
  created_at timestamptz default now()
);

-- 14. CUSTOMER FEEDBACK
create table public.customer_feedback (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  guest_name text default 'Guest',
  rating integer not null check (rating between 1 and 5),
  message text default '',
  created_at timestamptz default now()
);

-- 15. RATE LIMITS & AUDIT LOGS
create table public.rate_limits (
  key text primary key,
  hits integer not null default 1,
  window_start timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  actor_name text default '',
  actor_role text default '',
  action text not null,
  details jsonb default '{}'::jsonb,
  ip_address text default '',
  created_at timestamptz default now()
);

-- 16. HIGH-SPEED COMPOSITE INDEXES
create index idx_staff_login on public.staff_users(lower(login_id));
create index idx_customers_phone on public.customers(phone);
create index idx_cat_sort on public.categories(sort_order);
create index idx_menu_cat on public.menu_items(category_id, sort_order);
create index idx_menu_avail_sort on public.menu_items(available, sort_order);
create index idx_tables_name_lower on public.dining_tables(lower(name));
create index idx_sessions_table_open on public.table_sessions(table_id, status);
create index idx_orders_status on public.orders(status, created_at desc);
create index idx_orders_session on public.orders(session_id, status);
create index idx_orders_table_active on public.orders(table_id, status, created_at desc);
create index idx_pings_open on public.service_pings(resolved, created_at desc);
create index idx_pings_session on public.service_pings(session_id);
create index idx_res_time on public.reservations(reserved_for asc);

-- 17. HARDENED SECURITY DEFINER FUNCTIONS (Fixed search_path, Salted Blowfish, Min 6-Char Pass)
create or replace function public.upsert_staff_account(
  p_login_id text,
  p_password text,
  p_name text,
  p_role text,
  p_zone text default 'All'
) returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
begin
  if length(coalesce(p_password, '')) < 6 then
    raise exception 'Password must be at least 6 characters.';
  end if;
  insert into public.staff_users (login_id, password_hash, name, role, assigned_zone, active)
  values (lower(trim(p_login_id)), crypt(p_password, gen_salt('bf', 10)), trim(p_name), p_role, coalesce(nullif(trim(p_zone),''), 'All'), true)
  on conflict (login_id) do update
    set password_hash = crypt(p_password, gen_salt('bf', 10)),
        name = trim(p_name),
        role = p_role,
        assigned_zone = coalesce(nullif(trim(p_zone),''), 'All'),
        active = true
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.verify_staff_login(
  p_login_id text,
  p_password text
) returns table (
  id uuid,
  login_id text,
  name text,
  role text,
  assigned_zone text,
  on_duty boolean
)
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  return query
  select s.id, s.login_id, s.name, s.role, s.assigned_zone, s.on_duty
  from public.staff_users s
  where s.active = true
    and lower(s.login_id) = lower(trim(p_login_id))
    and s.password_hash = crypt(p_password, s.password_hash)
  limit 1;
end;
$$;

create or replace function public.change_staff_password(
  p_user_id uuid,
  p_old_password text,
  p_new_password text
) returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ok boolean;
begin
  if length(coalesce(p_new_password, '')) < 6 then
    raise exception 'New password must be at least 6 characters.';
  end if;
  update public.staff_users
  set password_hash = crypt(p_new_password, gen_salt('bf', 10))
  where id = p_user_id
    and active = true
    and password_hash = crypt(p_old_password, password_hash)
  returning true into v_ok;
  return coalesce(v_ok, false);
end;
$$;

create or replace function public.get_public_menu_bundle(p_table_name text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg jsonb;
  v_table record;
  v_session jsonb;
  v_cats jsonb;
  v_items jsonb;
  v_svcs jsonb;
  v_orders jsonb;
  v_pings jsonb;
  v_active_cnt integer;
begin
  select to_jsonb(c) into v_cfg from (
    select name, tagline, shop_type, logo_emoji, logo_path, banner_path, banner_title,
           accent_color, currency, second_lang_label, languages, welcome_msg,
           subscription_active, kitchen_paused, kitchen_pause_msg, show_request_bill_btn,
           geo_enabled, geo_lat, geo_lng, geo_radius_m, geo_block_title, geo_block_msg, geo_links,
           loyalty_tiers
    from public.restaurant_config where id = 1
  ) c;

  select * into v_table from public.dining_tables
  where lower(name) = lower(trim(coalesce(p_table_name, ''))) limit 1;
  if not found then
    select * into v_table from public.dining_tables order by name limit 1;
  end if;

  if v_table.id is not null and v_table.active_session_id is not null then
    select to_jsonb(s) into v_session from public.table_sessions s where s.id = v_table.active_session_id and s.status = 'open';
  end if;

  select coalesce(jsonb_agg(c order by c.sort_order), '[]'::jsonb) into v_cats from public.categories c;
  select coalesce(jsonb_agg(m order by m.sort_order), '[]'::jsonb) into v_items from public.menu_items m where m.available = true and (m.stock_count is null or m.stock_count > 0);
  select coalesce(jsonb_agg(s order by s.sort_order), '[]'::jsonb) into v_svcs from public.custom_services s where s.active = true;

  if v_table.id is not null then
    select coalesce(jsonb_agg(o order by o.created_at desc), '[]'::jsonb) into v_orders
    from (
      select id, order_code, items, total, status, chef_message, rejected_reason, created_at
      from public.orders
      where (v_table.active_session_id is not null and session_id = v_table.active_session_id)
         or (v_table.active_session_id is null and table_id = v_table.id and status <> 'completed')
      order by created_at desc limit 20
    ) o;

    select coalesce(jsonb_agg(p order by p.created_at desc), '[]'::jsonb) into v_pings
    from (
      select id, label, qty, price, created_at
      from public.service_pings
      where v_table.active_session_id is not null and session_id = v_table.active_session_id and price > 0
      order by created_at desc limit 20
    ) p;
  else
    v_orders := '[]'::jsonb;
    v_pings := '[]'::jsonb;
  end if;

  select count(*) into v_active_cnt from public.orders where status in ('new', 'prep');

  return jsonb_build_object(
    'config', v_cfg,
    'table', case when v_table.id is not null then to_jsonb(v_table) else null end,
    'session', v_session,
    'categories', v_cats,
    'menu_items', v_items,
    'custom_services', v_svcs,
    'table_orders', v_orders,
    'session_services', v_pings,
    'active_tickets', v_active_cnt
  );
end;
$$;

-- 18. MAXIMUM SECURITY LOCKDOWN (FORCE RLS + REVOKE ALL)
do $$
declare
  t text;
begin
  foreach t in array array[
    'restaurant_config','staff_users','customers','categories','menu_items',
    'dining_tables','table_sessions','reservations','inventory_items',
    'custom_services','orders','service_pings','customer_feedback',
    'rate_limits','audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant all privileges on all routines in schema public to service_role;

-- 19. STORAGE BUCKET (Public read-only; uploads strictly via backend service_role)
insert into storage.buckets (id, name, public)
values ('restaurant-media', 'restaurant-media', true)
on conflict (id) do nothing;

drop policy if exists "public_read_restaurant_media" on storage.objects;
create policy "public_read_restaurant_media"
on storage.objects for select
using (bucket_id = 'restaurant-media');

-- 20. INITIAL SEED DATA (All starter passwords = 123456 — min 6 chars)
insert into public.restaurant_config (id, name, tagline, shop_type, logo_emoji, accent_color, currency, second_lang_label)
values (1, 'Spice Garden', 'Authentic Indian Fine Dining', 'Restaurant', '🍛', '#ff6b35', '₹', 'हिंदी')
on conflict (id) do nothing;

select public.upsert_staff_account('superadmin@os.com', '123456', 'Platform Super Admin', 'superadmin', 'All');
select public.upsert_staff_account('admin@hotel.com', '123456', 'Restaurant Owner', 'admin', 'All');
select public.upsert_staff_account('manager@hotel.com', '123456', 'Floor Manager', 'manager', 'All');
select public.upsert_staff_account('chef@hotel.com', '123456', 'Head Chef Vikram', 'chef', 'All');
select public.upsert_staff_account('waiter@hotel.com', '123456', 'Waiter Amit', 'waiter', 'All');

insert into public.categories (id, name, name_alt, emoji, sort_order) values
  ('c0000001-0000-0000-0000-000000000001', 'Starters', 'स्टार्टर्स', '🥗', 0),
  ('c0000002-0000-0000-0000-000000000002', 'Main Course', 'मेन कोर्स', '🍛', 1),
  ('c0000003-0000-0000-0000-000000000003', 'Breads & Drinks', 'रोटी और पेय', '🫓', 2)
on conflict do nothing;

insert into public.menu_items (id, category_id, name, name_alt, description, description_alt, price, emoji, dietary, is_spicy, is_special, prep_mins, variants, addons, upsell_ids, sort_order) values
  (
    'd0000001-0000-0000-0000-000000000001', 'c0000001-0000-0000-0000-000000000001',
    'Paneer Tikka', 'पनीर टिक्का', 'Chargrilled tandoori cottage cheese with mint chutney', 'तंदूरी पनीर पुदीना चटनी के साथ',
    240, '🧀', 'veg', true, true, 12,
    '[{"name":"Half (4 pcs)","price_delta":0},{"name":"Full (8 pcs)","price_delta":160}]'::jsonb,
    '[{"name":"Extra Mint Chutney","price":25},{"name":"Butter Glaze","price":30}]'::jsonb,
    '["d0000003-0000-0000-0000-000000000003"]'::jsonb, 0
  ),
  (
    'd0000002-0000-0000-0000-000000000002', 'c0000002-0000-0000-0000-000000000002',
    'Paneer Butter Masala', 'पनीर बटर मसाला', 'Rich creamy tomato cashew gravy', 'मलाईदार टमाटर और काजू की ग्रेवी में पनीर',
    290, '🍲', 'veg', false, true, 15,
    '[{"name":"Regular","price_delta":0},{"name":"Jain Style","price_delta":0}]'::jsonb,
    '[{"name":"Extra Butter","price":35}]'::jsonb,
    '["d0000003-0000-0000-0000-000000000003"]'::jsonb, 0
  ),
  (
    'd0000003-0000-0000-0000-000000000003', 'c0000003-0000-0000-0000-000000000003',
    'Garlic Butter Naan', 'गार्लिक बटर नान', 'Clay-oven flatbread topped with roasted garlic & ghee', 'भुने लहसुन और घी के साथ तंदूरी नान',
    65, '🫓', 'veg', false, false, 5,
    '[]'::jsonb, '[{"name":"Extra Ghee","price":20}]'::jsonb, '[]'::jsonb, 0
  )
on conflict do nothing;

insert into public.dining_tables (name, display_name, seats, zone, status) values
  ('T-01', 'Window Corner', 4, 'AC Hall', 'ready'),
  ('T-02', 'Couple Booth', 2, 'AC Hall', 'ready'),
  ('T-03', 'Garden Lawn', 6, 'Garden', 'ready'),
  ('VIP-1', 'Family Lounge', 8, 'Private Lounge', 'ready')
on conflict do nothing;

insert into public.custom_services (label, emoji, price, sort_order) values
  ('Water Refill', '💧', 0, 0),
  ('Mineral Water Bottle', '🍾', 25, 1),
  ('Extra Cutlery', '🍴', 0, 2),
  ('Clean Table', '✨', 0, 3),
  ('Baby Chair', '🪑', 0, 4);

insert into public.inventory_items (name, category, quantity, unit, min_threshold) values
  ('Fresh Paneer', 'Dairy', 12, 'kg', 4),
  ('Basmati Rice', 'Grains', 25, 'kg', 8),
  ('Butter Blocks', 'Dairy', 6, 'kg', 3),
  ('Mineral Water Bottles', 'Beverages', 48, 'pcs', 12);
