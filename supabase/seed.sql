-- ============================================================================
-- RESTAURANT OS v3 PRO — INITIAL SEED & SUPER ADMIN OVERWRITE
-- ============================================================================
-- Run AFTER schema.sql.
-- Anytime you want to overwrite your Super Admin ID/Password directly in DB,
-- just edit the line below and run it in Supabase SQL Editor:

select public.upsert_staff_account(
  null,
  'superadmin@restaurantos.com',   -- <-- Your Super Admin Login ID / Email
  'SuperAdmin@123',                -- <-- Your Super Admin Password
  'Platform Super Admin',
  'superadmin'
);

-- Demo Shop 1 (with Quotas: max 10 staff, 20 tables, 100 dishes)
insert into public.shops (id, slug, name, tagline, shop_type, logo_emoji, accent_color, currency, tax_rate, max_staff, max_tables, max_menu_items)
values (
  '11111111-1111-1111-1111-111111111111', 'spice-garden', 'Spice Garden',
  'Authentic Indian Fine Dining', 'Restaurant', '🍛', '#ff6b35', '₹', 5.00,
  10, 20, 100
) on conflict (slug) do nothing;

-- Demo Shop 1 Owner & Staff (Email/ID + Password)
select public.upsert_staff_account('11111111-1111-1111-1111-111111111111', 'owner@spicegarden.com', 'Owner@123', 'Rajesh Patel', 'admin');
select public.upsert_staff_account('11111111-1111-1111-1111-111111111111', 'chef@spicegarden.com', 'Chef@123', 'Chef Vikram', 'chef');
select public.upsert_staff_account('11111111-1111-1111-1111-111111111111', 'waiter@spicegarden.com', 'Waiter@123', 'Amit Floor', 'waiter');

insert into public.categories (id, shop_id, name, emoji, sort_order) values
  ('c1111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'Starters', '🥗', 0),
  ('c1111111-1111-1111-1111-111111111112', '11111111-1111-1111-1111-111111111111', 'Main Course', '🍛', 1)
on conflict do nothing;

insert into public.menu_items (shop_id, category_id, name, description, price, emoji, dietary, prep_mins, available, sort_order) values
  ('11111111-1111-1111-1111-111111111111', 'c1111111-1111-1111-1111-111111111111', 'Paneer Tikka', 'Tandoor chargrilled cottage cheese', 240, '🧀', 'veg', 12, true, 0),
  ('11111111-1111-1111-1111-111111111111', 'c1111111-1111-1111-1111-111111111112', 'Paneer Butter Masala', 'Creamy tomato cashew gravy', 290, '🍲', 'veg', 15, true, 0);

insert into public.dining_tables (shop_id, name, seats, zone) values
  ('11111111-1111-1111-1111-111111111111', 'T-01', 4, 'AC Hall'),
  ('11111111-1111-1111-1111-111111111111', 'T-02', 2, 'AC Hall')
on conflict do nothing;
