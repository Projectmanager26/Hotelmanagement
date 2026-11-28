-- ============================================================================
-- RESTAURANT OS PRO v4 (SINGLE-TENANT DEDICATED EDITION)
-- ============================================================================
-- Run this ENTIRE script once in Supabase -> SQL Editor -> New Query.
-- It resets old tables cleanly, creates all v4 tables, creates the Storage
-- bucket for direct photo & 3D (.glb) uploads, locks RLS, and seeds starter data.

-- 1. CLEAN RESET
drop table if exists public.audit_logs cascade;
drop table if exists public.rate_limits cascade;
drop table if exists public.customer_feedback cascade;
drop table if exists public.service_pings cascade;
drop table if exists public.custom_services cascade;
drop table if exists public.orders cascade;
drop table if exists public.dining_tables cascade;
drop table if exists public.menu_items cascade;
drop table if exists public.categories cascade;
drop table if exists public.staff_users cascade;
drop table if exists public.restaurant_config cascade;
drop table if exists public.shops cascade;

drop function if exists public.upsert_staff_account(text, text, text, text, text) cascade;
drop function if exists public.verify_staff_login(text, text) cascade;
drop function if exists public.upsert_staff_account(uuid, text, text, text, text) cascade;
drop function if exists public.verify_staff_pin(text) cascade;
drop function if exists public.create_staff_user(uuid, text, text, text) cascade;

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

  -- Subscription (Controlled by Super Admin)
  subscription_active boolean not null default true,
  subscription_expires_at date default (current_date + interval '30 days')::date,
  max_staff integer not null default 20,
  max_tables integer not null default 40,
  max_menu_items integer not null default 200,

  -- Kitchen Pause / Closed Switch
  kitchen_paused boolean not null default false,
  kitchen_pause_msg text default 'Kitchen is temporarily paused. Please check back in a few minutes.',

  -- Optional Customer Buttons
  show_request_bill_btn boolean not null default true,

  -- Geofencing (Pick My Current Location)
  geo_enabled boolean not null default false,
  geo_lat double precision default 22.3072,
  geo_lng double precision default 73.1812,
  geo_radius_m integer default 120,

  -- Role Failover Config
  role_config jsonb default '{
    "chef_enabled": true,
    "waiter_enabled": true,
    "manager_enabled": true,
    "chef_can_edit_menu": false
  }'::jsonb,

  updated_at timestamptz default now()
);

-- 3. STAFF USERS (Super Admin, Admin, Manager, Chef, Waiter)
create table public.staff_users (
  id uuid primary key default gen_random_uuid(),
  login_id text unique not null,
  password_hash text not null,
  name text not null,
  role text not null check (role in ('superadmin', 'admin', 'manager', 'chef', 'waiter')),
  assigned_zone text default 'All', -- Optional zone assignment for waiters
  on_duty boolean not null default false,
  last_clock_in timestamptz,
  active boolean not null default true,
  created_at timestamptz default now()
);
create index idx_staff_login on public.staff_users(lower(login_id));

-- 4. CATEGORIES (with Bilingual Name & Drag-and-Drop Order)
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_alt text default '', -- Second language name (e.g. Hindi/Gujarati)
  emoji text default '🍽️',
  sort_order integer default 0,
  created_at timestamptz default now()
);

-- 5. MENU ITEMS (Photos, 3D Models, Variants, Add-ons, Schedules, Low Stock, Upsells)
create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete cascade,
  name text not null,
  name_alt text default '',
  description text default '',
  description_alt text default '',
  price numeric(10,2) not null default 0 check (price >= 0),
  emoji text default '🍛',
  photo_path text default '',     -- Uploaded to Supabase Storage
  model_3d_path text default '',  -- Uploaded .glb/.gltf to Supabase Storage
  dietary text default 'veg' check (dietary in ('veg', 'nonveg', 'jain')),
  is_spicy boolean not null default false,
  is_special boolean not null default false,
  prep_mins integer not null default 15,
  available boolean not null default true,
  stock_count integer,            -- NULL = unlimited; integer = low-stock countdown
  schedule_slot text default 'all' check (schedule_slot in ('all', 'breakfast', 'lunch', 'dinner')),
  variants jsonb not null default '[]'::jsonb, -- e.g. [{"name":"Half","price_delta":0},{"name":"Full","price_delta":120}]
  addons jsonb not null default '[]'::jsonb,   -- e.g. [{"name":"Extra Cheese","price":40}]
  upsell_ids jsonb not null default '[]'::jsonb, -- Array of menu_item UUIDs ("Pairs Well With")
  sort_order integer default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index idx_menu_cat on public.menu_items(category_id, sort_order);

-- 6. DINING TABLES
create table public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  seats integer default 4,
  zone text default 'Main Hall',
  created_at timestamptz default now()
);

-- 7. CUSTOM OPTIONAL SERVICES (e.g., Water Refill, Extra Cutlery, Baby Chair)
create table public.custom_services (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  emoji text default '🛎️',
  active boolean not null default true,
  sort_order integer default 0,
  created_at timestamptz default now()
);

-- 8. ORDERS (With Chef Accept/Reject + Optional Message + Item Checkoff + Performance Timestamps)
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null,
  table_id uuid references public.dining_tables(id) on delete set null,
  table_name text not null default 'Takeaway',
  table_zone text default 'Main Hall',
  items jsonb not null default '[]'::jsonb, -- Each item can have checked: true/false
  subtotal numeric(10,2) not null default 0,
  total numeric(10,2) not null default 0,
  status text not null default 'new' check (status in ('new', 'prep', 'ready', 'served', 'completed', 'rejected')),
  notes text default '',
  source text default 'qr' check (source in ('qr', 'pos')),

  -- Chef Accept / Reject Tracking
  chef_id uuid references public.staff_users(id) on delete set null,
  chef_name text default '',
  chef_message text default '',
  rejected_by text default '',
  rejected_reason text default '',

  -- Waiter Delivery Tracking
  waiter_id uuid references public.staff_users(id) on delete set null,
  waiter_name text default '',

  -- Performance Timestamps
  target_prep_mins integer default 15,
  prep_started_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index idx_orders_status on public.orders(status, created_at desc);

-- 9. SERVICE PINGS (Call Waiter, Request Bill, Custom Services)
create table public.service_pings (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  table_zone text default 'Main Hall',
  ping_type text not null,
  label text not null,
  resolved boolean not null default false,
  resolved_by text default '',
  created_at timestamptz default now()
);
create index idx_pings_open on public.service_pings(resolved, created_at desc);

-- 10. CUSTOMER FEEDBACK
create table public.customer_feedback (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  rating integer not null check (rating between 1 and 5),
  message text default '',
  created_at timestamptz default now()
);

-- 11. RATE LIMITS & AUDIT LOGS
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

-- 12. AUTH FUNCTIONS (Blowfish Hashed Passwords inside Postgres)
create or replace function public.upsert_staff_account(
  p_login_id text,
  p_password text,
  p_name text,
  p_role text,
  p_zone text default 'All'
) returns uuid as $$
declare
  v_id uuid;
begin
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
$$ language plpgsql security definer;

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
) as $$
begin
  return query
  select s.id, s.login_id, s.name, s.role, s.assigned_zone, s.on_duty
  from public.staff_users s
  where s.active = true
    and lower(s.login_id) = lower(trim(p_login_id))
    and s.password_hash = crypt(p_password, s.password_hash)
  limit 1;
end;
$$ language plpgsql security definer;

-- 13. LOCK DOWN ALL TABLES (ZERO DIRECT PUBLIC/ANON ACCESS)
alter table public.restaurant_config enable row level security;
alter table public.staff_users enable row level security;
alter table public.categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.dining_tables enable row level security;
alter table public.custom_services enable row level security;
alter table public.orders enable row level security;
alter table public.service_pings enable row level security;
alter table public.customer_feedback enable row level security;
alter table public.rate_limits enable row level security;
alter table public.audit_logs enable row level security;

revoke all on function public.upsert_staff_account(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.verify_staff_login(text, text) from public, anon, authenticated;

grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant all privileges on all routines in schema public to service_role;

-- 14. CREATE SUPABASE STORAGE BUCKET FOR UPLOADED PHOTOS & 3D MODELS (.glb)
insert into storage.buckets (id, name, public)
values ('restaurant-media', 'restaurant-media', true)
on conflict (id) do nothing;

-- Allow public read of uploaded dish photos & 3D models (uploads happen ONLY via backend service_role)
drop policy if exists "public_read_restaurant_media" on storage.objects;
create policy "public_read_restaurant_media"
on storage.objects for select
using (bucket_id = 'restaurant-media');

-- 15. INITIAL SEED DATA
insert into public.restaurant_config (id, name, tagline, shop_type, logo_emoji, accent_color, currency, second_lang_label)
values (1, 'Spice Garden', 'Authentic Indian Fine Dining', 'Restaurant', '🍛', '#ff6b35', '₹', 'हिंदी')
on conflict (id) do nothing;

-- Default Accounts (Change passwords before selling!)
select public.upsert_staff_account('superadmin@os.com', 'Super@123', 'Platform Super Admin', 'superadmin', 'All');
select public.upsert_staff_account('admin@hotel.com', 'Admin@123', 'Restaurant Owner', 'admin', 'All');
select public.upsert_staff_account('manager@hotel.com', 'Manager@123', 'Floor Manager', 'manager', 'All');
select public.upsert_staff_account('chef@hotel.com', 'Chef@123', 'Head Chef Vikram', 'chef', 'All');
select public.upsert_staff_account('waiter@hotel.com', 'Waiter@123', 'Waiter Amit', 'waiter', 'All');

-- Starter Categories
insert into public.categories (id, name, name_alt, emoji, sort_order) values
  ('c0000001-0000-0000-0000-000000000001', 'Starters', 'स्टार्टर्स', '🥗', 0),
  ('c0000002-0000-0000-0000-000000000002', 'Main Course', 'मेन कोर्स', '🍛', 1),
  ('c0000003-0000-0000-0000-000000000003', 'Breads & Drinks', 'रोटी और पेय', '🫓', 2)
on conflict do nothing;

-- Starter Dishes (with variants, add-ons, bilingual names, and Chef's Special)
insert into public.menu_items (id, category_id, name, name_alt, description, description_alt, price, emoji, dietary, is_spicy, is_special, prep_mins, variants, addons, upsell_ids, sort_order) values
  (
    'm0000001-0000-0000-0000-000000000001', 'c0000001-0000-0000-0000-000000000001',
    'Paneer Tikka', 'पनीर टिक्का', 'Chargrilled tandoori cottage cheese with mint chutney', 'तंदूरी पनीर पुदीना चटनी के साथ',
    240, '🧀', 'veg', true, true, 12,
    '[{"name":"Half (4 pcs)","price_delta":0},{"name":"Full (8 pcs)","price_delta":160}]'::jsonb,
    '[{"name":"Extra Mint Chutney","price":25},{"name":"Butter Glaze","price":30}]'::jsonb,
    '["m0000003-0000-0000-0000-000000000003"]'::jsonb, 0
  ),
  (
    'm0000002-0000-0000-0000-000000000002', 'c0000002-0000-0000-0000-000000000002',
    'Paneer Butter Masala', 'पनीर बटर मसाला', 'Rich creamy tomato cashew gravy', 'मलाईदार टमाटर और काजू की ग्रेवी में पनीर',
    290, '🍲', 'veg', false, true, 15,
    '[{"name":"Regular","price_delta":0},{"name":"Jain Style","price_delta":0}]'::jsonb,
    '[{"name":"Extra Butter","price":35}]'::jsonb,
    '["m0000003-0000-0000-0000-000000000003"]'::jsonb, 0
  ),
  (
    'm0000003-0000-0000-0000-000000000003', 'c0000003-0000-0000-0000-000000000003',
    'Garlic Butter Naan', 'गार्लिक बटर नान', 'Clay-oven flatbread topped with roasted garlic & ghee', 'भुने लहसुन और घी के साथ तंदूरी नान',
    65, '🫓', 'veg', false, false, 5,
    '[]'::jsonb, '[{"name":"Extra Ghee","price":20}]'::jsonb, '[]'::jsonb, 0
  )
on conflict do nothing;

-- Starter Tables
insert into public.dining_tables (name, seats, zone) values
  ('T-01', 4, 'AC Hall'),
  ('T-02', 2, 'AC Hall'),
  ('T-03', 6, 'Garden'),
  ('VIP-1', 8, 'Private Lounge')
on conflict do nothing;

-- Starter Custom Optional Services
insert into public.custom_services (label, emoji, sort_order) values
  ('Water Refill', '💧', 0),
  ('Extra Cutlery', '🍴', 1),
  ('Clean Table', '✨', 2),
  ('Baby Chair', '🪑', 3);
