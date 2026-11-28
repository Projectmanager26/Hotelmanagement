# Restaurant OS Pro v5.0 (Ultra-Fast Hardened Single-Tenant Edition)

## What's New in v5.0
- **All Core Fixes:** Fixed `orders_chef_id_fkey`, fixed stretched variant/add-on checkboxes, fixed color picker closing during polling, added FIFO 3x repeating voice queue with selectable accents, and enforced 60s cooldown + Quantity prompt + Big Confirmation Popup on orders & services.
- **Strict Entry Geofencing:** Prompts for GPS on QR scan and immediately blocks out-of-range users with your custom Admin message + multiple clickable links.
- **Interactive Floor Plan Matrix & Table Sessions:** Color-coded matrix (Ready to Serve, Active, Reserved, Needs Cleaning) for Admin, Manager & Waiter with Opt-In, View Bill, Opt-Out, and Waiter "Mark Cleaned & Ready".
- **Counter / Receptionist Order Mode:** Walk-in & takeaway ordering straight to Chef KDS with bold `COUNTER` badge.
- **Guest Identity, Loyalty Tiers & Reservations:** Prompts for Guest Name (no password login) + optional Phone to unlock Loyalty Tiers (Bronze → Silver → Gold → VIP) and Advance Table Reservations.
- **Inventory, Weekly Trends & Mail App:** Kitchen stock tracker, 7-day revenue/order bar chart, and pluggable Mail App (Webhook / Resend) for weekly owner reports.
- **Maximum Security:** Minimum 6-character salted Blowfish passwords (`pgcrypto` + optional `PASSWORD_PEPPER`), Change Password (Old + 2x New), `FORCE ROW LEVEL SECURITY`, `REVOKE ALL` from public/anon/authenticated, `HttpOnly; SameSite=Strict` JWT cookies, and IP + per-table rate limiting.

## Quick Launch
1. Run `supabase/schema.sql` in **Supabase → SQL Editor → New Query**.
2. Push this folder to GitHub and deploy on Vercel.
3. Starter logins (all password: **`123456`** — change immediately via the 🔑 button):
   - `superadmin@os.com` / `123456`
   - `admin@hotel.com` / `123456`
   - `manager@hotel.com` / `123456`
   - `chef@hotel.com` / `123456`
   - `waiter@hotel.com` / `123456`
