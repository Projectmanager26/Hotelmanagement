-- ============================================================================
-- RESTAURANT OS PRO v4.2 — UPGRADE SCRIPT (NO DATA LOSS)
-- ============================================================================
-- Run this in Supabase -> SQL Editor -> New Query.

-- 1. Config additions: Geofence popup message + multiple links, Chef reject toggle, Multiple languages
alter table public.restaurant_config
  add column if not exists geo_block_title text default 'You Are Outside Our Dining Area',
  add column if not exists geo_block_msg text default 'Table QR ordering is only available inside the restaurant. Visit us or check our links below:',
  add column if not exists geo_links jsonb not null default '[{"emoji":"📍","label":"Get Directions (Google Maps)","url":"https://maps.google.com"},{"emoji":"🌐","label":"Visit Our Website","url":"https://example.com"}]'::jsonb,
  add column if not exists chef_can_reject boolean not null default true,
  add column if not exists languages jsonb not null default '[{"code":"en","label":"English"},{"code":"hi","label":"हिंदी"},{"code":"gu","label":"ગુજરાતી"}]'::jsonb;

-- 2. Table friendly display name (e.g., T-01 -> "AC Window Corner")
alter table public.dining_tables
  add column if not exists display_name text default '';

-- 3. Multi-language translations JSONB for categories & menu items
alter table public.categories
  add column if not exists translations jsonb not null default '{}'::jsonb;

alter table public.menu_items
  add column if not exists translations jsonb not null default '{}'::jsonb;

-- 4. Paid Additional / Custom Services
alter table public.custom_services
  add column if not exists price numeric(10,2) not null default 0 check (price >= 0);

alter table public.service_pings
  add column if not exists price numeric(10,2) not null default 0;

-- 5. Update High-Speed Single-RPC Menu Bundle to include all v4.2 fields
create or replace function public.get_public_menu_bundle(p_table_name text default '')
returns jsonb as $$
declare
  v_cfg jsonb;
  v_table record;
  v_cats jsonb;
  v_items jsonb;
  v_svcs jsonb;
  v_orders jsonb;
  v_active_cnt integer;
begin
  select to_jsonb(c) into v_cfg from (
    select name, tagline, shop_type, logo_emoji, logo_path, banner_path, banner_title,
           accent_color, currency, second_lang_label, languages, subscription_active,
           kitchen_paused, kitchen_pause_msg, show_request_bill_btn,
           geo_enabled, geo_lat, geo_lng, geo_radius_m, geo_block_title, geo_block_msg, geo_links
    from public.restaurant_config where id = 1
  ) c;

  select * into v_table from public.dining_tables
  where lower(name) = lower(trim(coalesce(p_table_name, ''))) limit 1;
  if not found then
    select * into v_table from public.dining_tables order by name limit 1;
  end if;

  select coalesce(jsonb_agg(c order by c.sort_order), '[]'::jsonb) into v_cats
  from public.categories c;

  select coalesce(jsonb_agg(m order by m.sort_order), '[]'::jsonb) into v_items
  from public.menu_items m
  where m.available = true and (m.stock_count is null or m.stock_count > 0);

  select coalesce(jsonb_agg(s order by s.sort_order), '[]'::jsonb) into v_svcs
  from public.custom_services s where s.active = true;

  if v_table.id is not null then
    select coalesce(jsonb_agg(o order by o.created_at desc), '[]'::jsonb) into v_orders
    from (
      select id, order_code, items, total, status, chef_message, rejected_reason, created_at
      from public.orders
      where table_id = v_table.id and status <> 'completed'
      order by created_at desc limit 10
    ) o;
  else
    v_orders := '[]'::jsonb;
  end if;

  select count(*) into v_active_cnt from public.orders where status in ('new', 'prep');

  return jsonb_build_object(
    'config', v_cfg,
    'table', case when v_table.id is not null then to_jsonb(v_table) else null end,
    'categories', v_cats,
    'menu_items', v_items,
    'custom_services', v_svcs,
    'table_orders', v_orders,
    'active_tickets', v_active_cnt
  );
end;
$$ language plpgsql security definer;

revoke all on function public.get_public_menu_bundle(text) from public, anon, authenticated;
grant execute on function public.get_public_menu_bundle(text) to service_role;
