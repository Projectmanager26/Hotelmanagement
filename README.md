# Restaurant OS v3 Pro — Enterprise Multi-Tenant SaaS

## Upgrades in v3 Pro
1. **Email / Login ID + Password Authentication:** Blowfish (`pgcrypto`) password hashing inside Postgres + `HttpOnly; SameSite=Strict; Secure` JWT cookies.
2. **Direct DB Super Admin Overwrite:** Run one SQL line (`upsert_staff_account`) in Supabase anytime to set or overwrite your Super Admin Email/ID and Password.
3. **Super Admin Resource Quotas:** Set `max_staff`, `max_tables`, and `max_menu_items` per restaurant. Enforced strictly on the backend API.
4. **One-Click CSV Export:** Export `shops`, `staff_users`, `orders`, `menu_items`, `dining_tables`, and `audit_logs` directly to Excel-ready `.csv` files.
5. **Zero Frontend Keys + Locked RLS + Rate Limiting + Server-Side Pricing & Geofencing.**
