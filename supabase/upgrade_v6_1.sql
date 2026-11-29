-- ============================================================================
-- RESTAURANT OS PRO v6.1 — SMART VERSIONED SYNC, 4x4 WEB EDITOR & LIVE PUBLISH
-- ============================================================================
-- Safe to run on top of v5.x or v6.0 (non-destructive).
-- ============================================================================

alter table public.restaurant_config
  add column if not exists open_time text default '11:00',
  add column if not exists close_time text default '23:00',
  add column if not exists enforce_hours boolean not null default false,
  add column if not exists dashboard_refresh_sec integer not null default 15,
  add column if not exists website_refresh_sec integer not null default 60,
  add column if not exists menu_check_sec integer not null default 30,
  add column if not exists menu_version integer not null default 1,
  add column if not exists website_version integer not null default 1,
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

alter table public.menu_items
  add column if not exists web_featured boolean not null default false;

-- Mark chef specials as web_featured by default if none are set yet
update public.menu_items set web_featured = true
where is_special = true and not exists (select 1 from public.menu_items where web_featured = true);

-- Offers table (if upgrading directly from v5.x)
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

-- Update get_public_menu_bundle to support ALL dishes for Public Website (p_include_unavailable = true)
drop function if exists public.get_public_menu_bundle(text) cascade;
drop function if exists public.get_public_menu_bundle(text, boolean) cascade;

create or replace function public.get_public_menu_bundle(
  p_table_name text default '',
  p_include_unavailable boolean default false
)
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
           website_refresh_sec, menu_check_sec, menu_version, website_version,
           customer_theme, website_config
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

  if p_include_unavailable then
    select coalesce(jsonb_agg(m order by m.sort_order), '[]'::jsonb) into v_items from public.menu_items m;
  else
    select coalesce(jsonb_agg(m order by m.sort_order), '[]'::jsonb) into v_items
    from public.menu_items m where m.available = true and (m.stock_count is null or m.stock_count > 0);
  end if;

  select coalesce(jsonb_agg(s order by s.sort_order), '[]'::jsonb) into v_svcs from public.custom_services s where s.active = true;
  select coalesce(jsonb_agg(o order by o.sort_order, o.created_at desc), '[]'::jsonb) into v_offers from public.offers o where o.active = true;

  if v_table.id is not null and not p_include_unavailable then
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

revoke all on function public.get_public_menu_bundle(text, boolean) from public, anon, authenticated;
grant execute on function public.get_public_menu_bundle(text, boolean) to service_role;
