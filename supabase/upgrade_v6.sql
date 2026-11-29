-- ============================================================================
-- RESTAURANT OS PRO v6.0 — NON-DESTRUCTIVE UPGRADE MIGRATION (RUN ON v5.x DB)
-- ============================================================================
-- Adds:
--   * Daily Open/Close timing, Dashboard/Website refresh timers, Locked Customer Theme
--   * Public Website CMS config (Hero, SEO, Contact, WhatsApp, Map)
--   * Offers table (for Table QR + Public Website) with FORCE RLS
--   * update_staff_credentials RPC (allows any user to change Email/Login ID & Password)
--   * Updated get_public_menu_bundle RPC (includes offers, operating hours, locked theme)
-- ============================================================================

alter table public.restaurant_config
  add column if not exists open_time text default '11:00',
  add column if not exists close_time text default '23:00',
  add column if not exists enforce_hours boolean not null default false,
  add column if not exists dashboard_refresh_sec integer not null default 15,
  add column if not exists website_refresh_sec integer not null default 60,
  add column if not exists customer_theme text not null default 'midnight',
  add column if not exists website_config jsonb not null default '{
    "enabled": true,
    "hero_image": "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1600&q=80",
    "seo_description": "Experience authentic flavors and contemporary fine dining. Explore our signature dishes, live offers, and location.",
    "phone": "+91 79 2640 8899",
    "whatsapp": "917926408899",
    "email": "dining@spicegarden.in",
    "address": "Plot 42, SG Highway, Ahmedabad, Gujarat",
    "map_mode": "query",
    "map_query": "SG Highway, Ahmedabad, Gujarat",
    "map_lat": "23.0338",
    "map_lng": "72.5070",
    "map_embed": ""
  }'::jsonb;

-- Offers Table (Table QR + Public Website)
create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  badge text not null default '20% OFF',
  code text not null default 'WELCOME20',
  description text default '',
  valid_until date default (current_date + interval '30 days')::date,
  active boolean not null default true,
  sort_order integer default 0,
  created_at timestamptz default now()
);

create index if not exists idx_offers_active on public.offers(active, sort_order);

alter table public.offers enable row level security;
alter table public.offers force row level security;
revoke all on public.offers from public, anon, authenticated;
grant all privileges on public.offers to service_role;

-- Seed 2 starter offers if empty
insert into public.offers (title, badge, code, description, valid_until, active, sort_order)
select 'Royal Weekend Feast', '20% OFF', 'WEEKEND20', 'Enjoy 20% off your dining bill on orders above ₹1,499.', (current_date + interval '60 days')::date, true, 0
where not exists (select 1 from public.offers);

insert into public.offers (title, badge, code, description, valid_until, active, sort_order)
select 'Complimentary Dessert', 'FREE SWEET', 'SWEETTREAT', 'Free signature dessert on table orders above ₹1,200.', (current_date + interval '60 days')::date, true, 1
where (select count(*) from public.offers) < 2;

-- RPC: Update Login ID / Email and/or Password (verifies old password, min 6 chars)
create or replace function public.update_staff_credentials(
  p_user_id uuid,
  p_old_password text,
  p_new_login_id text default null,
  p_new_password text default null
) returns table (
  id uuid,
  login_id text,
  name text,
  role text,
  assigned_zone text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_cur record;
  v_next_login text;
begin
  select * into v_cur from public.staff_users
  where staff_users.id = p_user_id
    and active = true
    and password_hash = crypt(p_old_password, password_hash);

  if not found then
    raise exception 'Current password is incorrect.';
  end if;

  v_next_login := coalesce(nullif(lower(trim(p_new_login_id)), ''), v_cur.login_id);
  if p_new_password is not null and p_new_password <> '' then
    if length(p_new_password) < 6 then
      raise exception 'New password must be at least 6 characters.';
    end if;
    update public.staff_users
    set login_id = v_next_login,
        password_hash = crypt(p_new_password, gen_salt('bf', 10))
    where staff_users.id = p_user_id;
  else
    update public.staff_users
    set login_id = v_next_login
    where staff_users.id = p_user_id;
  end if;

  return query
  select s.id, s.login_id, s.name, s.role, s.assigned_zone
  from public.staff_users s where s.id = p_user_id;
end;
$$;

revoke all on function public.update_staff_credentials(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.update_staff_credentials(uuid, text, text, text) to service_role;

-- Update single-RPC public menu bundle to include offers, hours, locked customer_theme, website_config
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
  v_offers jsonb;
  v_orders jsonb;
  v_pings jsonb;
  v_active_cnt integer;
begin
  select to_jsonb(c) into v_cfg from (
    select name, tagline, shop_type, logo_emoji, logo_path, banner_path, banner_title,
           accent_color, currency, second_lang_label, languages, welcome_msg,
           subscription_active, kitchen_paused, kitchen_pause_msg, show_request_bill_btn,
           geo_enabled, geo_lat, geo_lng, geo_radius_m, geo_block_title, geo_block_msg, geo_links,
           loyalty_tiers, open_time, close_time, enforce_hours,
           website_refresh_sec, customer_theme, website_config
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
  select coalesce(jsonb_agg(o order by o.sort_order, o.created_at desc), '[]'::jsonb) into v_offers from public.offers o where o.active = true;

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
    'offers', v_offers,
    'table_orders', v_orders,
    'session_services', v_pings,
    'active_tickets', v_active_cnt
  );
end;
$$;
