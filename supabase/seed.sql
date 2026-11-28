-- ============================================================================
-- RESTAURANT OS v2 — DEMO SEED DATA (Hashed PINs)
-- ============================================================================
-- Run AFTER schema.sql in Supabase SQL Editor.

insert into public.shops (id, slug, name, tagline, shop_type, logo_emoji, accent_color, currency, tax_rate, geo_lat, geo_lng, geo_radius_m)
values
  ('11111111-1111-1111-1111-111111111111', 'spice-garden', 'Spice Garden', 'Authentic Indian Fine Dining', 'Restaurant', '🍛', '#ff6b35', '₹', 5.00, 22.3072, 73.1812, 120),
  ('22222222-2222-2222-2222-222222222222', 'urban-brew', 'Urban Brew Café', 'Artisan Coffee & Bakes', 'Café', '☕', '#10b981', '₹', 5.00, 22.3100, 73.1850, 80)
on conflict (slug) do nothing;

-- Staff with Blowfish-hashed PINs (change these immediately before going live!)
select public.create_staff_user(null, 'Platform Owner', 'superadmin', '0000');
select public.create_staff_user('11111111-1111-1111-1111-111111111111', 'Rajesh Patel', 'admin', '1111');
select public.create_staff_user('11111111-1111-1111-1111-111111111111', 'Chef Vikram', 'chef', '2222');
select public.create_staff_user('11111111-1111-1111-1111-111111111111', 'Amit Floor', 'waiter', '3333');
select public.create_staff_user('11111111-1111-1111-1111-111111111111', 'Priya Desk', 'receptionist', '4444');
select public.create_staff_user('22222222-2222-2222-2222-222222222222', 'Neha Shah', 'admin', '5555');
select public.create_staff_user('22222222-2222-2222-2222-222222222222', 'Barista Kabir', 'chef', '6666');

insert into public.categories (id, shop_id, name, emoji, sort_order) values
  ('c1111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'Starters', '🥗', 0),
  ('c1111111-1111-1111-1111-111111111112', '11111111-1111-1111-1111-111111111111', 'Main Course', '🍛', 1),
  ('c1111111-1111-1111-1111-111111111113', '11111111-1111-1111-1111-111111111111', 'Breads', '🫓', 2),
  ('c2222222-2222-2222-2222-222222222221', '22222222-2222-2222-2222-222222222222', 'Coffee', '☕', 0)
on conflict do nothing;

insert into public.menu_items (shop_id, category_id, name, description, price, emoji, dietary, prep_mins, available, sort_order) values
  ('11111111-1111-1111-1111-111111111111', 'c1111111-1111-1111-1111-111111111111', 'Paneer Tikka', 'Tandoor chargrilled cottage cheese', 240, '🧀', 'veg', 12, true, 0),
  ('11111111-1111-1111-1111-111111111111', 'c1111111-1111-1111-1111-111111111111', 'Crispy Veg Manchurian', 'Wok-tossed dumplings in garlic sauce', 190, '🥟', 'jain', 10, true, 1),
  ('11111111-1111-1111-1111-111111111111', 'c1111111-1111-1111-1111-111111111112', 'Paneer Butter Masala', 'Creamy tomato cashew gravy', 290, '🍲', 'veg', 15, true, 0),
  ('11111111-1111-1111-1111-111111111111', 'c1111111-1111-1111-1111-111111111113', 'Butter Naan', 'Clay oven flatbread with ghee', 55, '🫓', 'veg', 5, true, 0),
  ('22222222-2222-2222-2222-222222222222', 'c2222222-2222-2222-2222-222222222221', 'Hazelnut Cappuccino', 'Double espresso with velvety microfoam', 165, '☕', 'veg', 5, true, 0);

insert into public.dining_tables (shop_id, name, seats, zone) values
  ('11111111-1111-1111-1111-111111111111', 'T-01', 4, 'AC Hall'),
  ('11111111-1111-1111-1111-111111111111', 'T-02', 2, 'AC Hall'),
  ('11111111-1111-1111-1111-111111111111', 'VIP-1', 8, 'Private Lounge'),
  ('22222222-2222-2222-2222-222222222222', 'C-01', 2, 'Window')
on conflict do nothing;
