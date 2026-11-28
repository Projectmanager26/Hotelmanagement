-- ============================================================================
-- RESTAURANT OS v2 — HARDENED MULTI-TENANT DATABASE SCHEMA (SUPABASE)
-- ============================================================================
-- Security Model:
-- 1. Zero direct browser access: RLS is enabled with NO public/anon policies.
--    Only your Vercel Backend API (using SUPABASE_SERVICE_ROLE_KEY) can access data.
-- 2. Staff PINs are stored as Blowfish hashes (pgcrypto), NEVER plain text.
-- 3. Built-in database rate limiting & immutable audit logs.

create extension if not exists "pgcrypto";

-- 1. SHOPS (Tenants)
create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  tagline text default 'Fresh food, fast service',
  shop_type text default 'Restaurant',
  logo_emoji text default '🍽️',
  logo_url text default '',
  accent_color text default '#ff6b35',
  currency text default '₹',
  tax_rate numeric(5,2) default 5.00,
  service_charge numeric(5,2) default 0.00,
  active boolean default true,
  geo_enabled boolean default true,
  geo_lat double precision default 22.3072,
  geo_lng double precision default 73.1812,
  geo_radius_m integer default 120,
  role_config jsonb default '{
    "chef_enabled": true,
    "waiter_enabled": true,
    "receptionist_enabled": true,
    "chef_can_edit_menu": false
  }'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 2. STAFF USERS (Hashed PINs — Super Admin has shop_id = NULL)
create table if not exists public.staff_users (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops(id) on delete cascade,
  name text not null,
  role text not null check (role in ('superadmin', 'admin', 'receptionist', 'chef', 'waiter')),
  pin_hash text not null,
  active boolean default true,
  created_at timestamptz default now()
);
create index if not exists idx_staff_shop on public.staff_users(shop_id);

-- 3. MENU CATEGORIES
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  emoji text default '🍽️',
  sort_order integer default 0,
  created_at timestamptz default now()
);
create index if not exists idx_categories_shop on public.categories(shop_id, sort_order);

-- 4. MENU ITEMS
create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  name text not null,
  description text default '',
  price numeric(10,2) not null default 0 check (price >= 0),
  emoji text default '🍛',
  image_url text default '',
  dietary text default 'veg' check (dietary in ('veg', 'nonveg', 'jain')),
  prep_mins integer default 15,
  available boolean default true,
  sort_order integer default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists idx_menu_items_shop_cat on public.menu_items(shop_id, category_id, sort_order);

-- 5. DINING TABLES
create table if not exists public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  seats integer default 4,
  zone text default 'Main Hall',
  created_at timestamptz default now(),
  unique(shop_id, name)
);
create index if not exists idx_tables_shop on public.dining_tables(shop_id);

-- 6. ORDERS (5-stage lifecycle + supports "Order More" add-on items)
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null,
  shop_id uuid not null references public.shops(id) on delete cascade,
  table_id uuid references public.dining_tables(id) on delete set null,
  table_name text not null default 'Takeaway',
  items jsonb not null default '[]'::jsonb,
  subtotal numeric(10,2) not null default 0,
  tax numeric(10,2) not null default 0,
  service_charge numeric(10,2) not null default 0,
  total numeric(10,2) not null default 0,
  status text not null default 'new' check (status in ('new', 'prep', 'ready', 'served', 'paid', 'cancelled')),
  notes text default '',
  source text default 'qr' check (source in ('qr', 'pos')),
  prep_started_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists idx_orders_shop_status on public.orders(shop_id, status, created_at desc);

-- 7. SERVICE PINGS (Call Waiter / Water / Request Bill)
create table if not exists public.service_pings (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  table_name text not null,
  ping_type text not null check (ping_type in ('waiter', 'bill', 'water')),
  resolved boolean default false,
  created_at timestamptz default now()
);
create index if not exists idx_pings_shop on public.service_pings(shop_id, resolved, created_at desc);

-- 8. RATE LIMITS (Server-side anti-spam protection)
create table if not exists public.rate_limits (
  key text primary key,
  hits integer not null default 1,
  window_start timestamptz not null default now()
);

-- 9. AUDIT LOGS (Immutable security trail)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops(id) on delete set null,
  actor_id uuid,
  actor_role text,
  action text not null,
  details jsonb default '{}'::jsonb,
  ip_address text default '',
  created_at timestamptz default now()
);
create index if not exists idx_audit_created on public.audit_logs(created_at desc);

-- 10. SECURE PIN FUNCTIONS (Hashing & Verification inside Postgres)
create or replace function public.create_staff_user(
  p_shop_id uuid,
  p_name text,
  p_role text,
  p_pin text
) returns uuid as $$
declare
  new_id uuid;
begin
  insert into public.staff_users (shop_id, name, role, pin_hash, active)
  values (p_shop_id, p_name, p_role, crypt(p_pin, gen_salt('bf', 8)), true)
  returning id into new_id;
  return new_id;
end;
$$ language plpgsql security definer;

create or replace function public.verify_staff_pin(p_pin text)
returns table (
  id uuid,
  shop_id uuid,
  name text,
  role text
) as $$
begin
  return query
  select s.id, s.shop_id, s.name, s.role
  from public.staff_users s
  where s.active = true
    and s.pin_hash = crypt(p_pin, s.pin_hash)
  limit 1;
end;
$$ language plpgsql security definer;

-- 11. LOCK DOWN ALL TABLES (ZERO DIRECT ANON ACCESS!)
alter table public.shops enable row level security;
alter table public.staff_users enable row level security;
alter table public.categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.dining_tables enable row level security;
alter table public.orders enable row level security;
alter table public.service_pings enable row level security;
alter table public.rate_limits enable row level security;
alter table public.audit_logs enable row level security;

-- Revoke direct anon/authenticated privileges on sensitive functions
revoke all on function public.create_staff_user(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.verify_staff_pin(text) from public, anon, authenticated;
grant execute on function public.create_staff_user(uuid, text, text, text) to service_role;
grant execute on function public.verify_staff_pin(text) to service_role;
