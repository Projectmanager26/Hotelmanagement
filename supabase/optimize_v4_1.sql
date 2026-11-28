-- ============================================================================
-- RESTAURANT OS PRO v4.1 — PERFORMANCE & SCALABILITY UPGRADE (NO DATA LOSS)
-- ============================================================================
-- Run this in Supabase -> SQL Editor -> New Query.
-- Cuts QR menu load time from 6 queries down to 1 ultra-fast Postgres RPC.

-- 1. High-Speed Composite Indexes
create index if not exists idx_menu_avail_sort on public.menu_items(available, sort_order);
create index if not exists idx_cat_sort on public.categories(sort_order);
create index if not exists idx_tables_name_lower on public.dining_tables(lower(name));
create index if not exists idx_orders_table_active on public.orders(table_id, status, created_at desc);

-- 2. Single-Round-Trip Public Menu RPC (Replaces 6 separate queries with 1)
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
           accent_color, currency, second_lang_label, subscription_active,
           kitchen_paused, kitchen_pause_msg, show_request_bill_btn, geo_enabled, geo_radius_m
    from public.restaurant_config where id = 1
  ) c;

  -- Case-insensitive table lookup with fallback to first table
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
